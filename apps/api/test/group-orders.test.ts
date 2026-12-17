import { describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { endOfParisDay } from "@equideos/shared";
import { auditLog, groupOrder, interaction, notification, participation } from "../src/db/schema";
import * as cmd from "../src/services/group-orders/commands";
import { computeTotals } from "../src/services/group-orders/core";
import { getOrderView, listNearby, listSimilar } from "../src/services/group-orders/queries";
import { sweep } from "../src/jobs/sweep";
import { at, makeMember, setupDb, T0, type Member } from "./helpers";

const { db, ownerDb } = setupDb();

const c = (m: Member, now: Date = T0) => ({ db, actor: m.actor, now });
const DEADLINE = "2027-01-30"; // 26 jours après T0
const deadlineAt = endOfParisDay(DEADLINE);
const afterDeadline = (days: number) => new Date(deadlineAt.getTime() + days * 86_400_000 + 60_000);

async function order(id: string) {
  const [o] = await db.select().from(groupOrder).where(eq(groupOrder.interactionId, id));
  return o!;
}
async function events(accountId: string, event: string) {
  return db.select().from(notification).where(and(eq(notification.accountId, accountId), eq(notification.event, event)));
}
async function publishedOrder(initiator: Member, estimateCents = 10_000, deadline = DEADLINE) {
  const { id } = await cmd.createDraft(c(initiator), { postalCode: "22600", deadline, estimateCents });
  await cmd.publish(c(initiator), id);
  return id;
}

describe("création et publication", () => {
  it("crée un brouillon avec identifiant EC, initiateur participant et réceptionnaire", async () => {
    const lou = await makeMember(db, "Lou_22");
    const { id, ecCode } = await cmd.createDraft(c(lou), { postalCode: "22600", deadline: DEADLINE, estimateCents: 12_000 });
    expect(ecCode).toMatch(/^EC-[A-HJ-NP-Z2-9]{6}$/);
    const o = await order(id);
    expect(o).toMatchObject({ status: "draft", thresholdCents: 35_000, receiverId: lou.id, totalCents: 12_000, participantCount: 1 });
    // Un brouillon est invisible pour les autres membres.
    const other = await makeMember(db, "Claire_M");
    await expect(getOrderView(db, other.actor, id, T0)).rejects.toMatchObject({ status: 404 });
  });

  it("refuse la zone 4 et les codes postaux hors grille", async () => {
    const m = await makeMember(db, "Corse_1", "22600");
    await expect(cmd.createDraft(c(m), { postalCode: "20000", deadline: DEADLINE, estimateCents: 1000 })).rejects.toMatchObject({ code: "ZONE_NOT_SERVED" });
    await expect(cmd.createDraft(c(m), { postalCode: "75001", deadline: DEADLINE, estimateCents: 1000 })).rejects.toMatchObject({ code: "ZONE_UNKNOWN" });
  });

  it("applique le seuil de la zone 3 et exige un réceptionnaire de la même zone", async () => {
    const m = await makeMember(db, "Breton", "22600");
    const { id } = await cmd.createDraft(c(m), { postalCode: "38000", deadline: DEADLINE, estimateCents: 1000 });
    expect((await order(id)).thresholdCents).toBe(45_000);
    await expect(cmd.publish(c(m), id)).rejects.toMatchObject({ code: "RECEIVER_OUT_OF_ZONE" });
  });

  it("refuse une date limite hors de 3 à 60 jours à la publication", async () => {
    const m = await makeMember(db, "Lou_22");
    const { id } = await cmd.createDraft(c(m), { postalCode: "22600", deadline: "2027-01-05", estimateCents: 1000 });
    await expect(cmd.publish(c(m), id)).rejects.toMatchObject({ code: "DEADLINE_OUT_OF_RANGE" });
  });

  it("fige zone, seuil et identifiant après publication (garde en base)", async () => {
    const lou = await makeMember(db, "Lou_22");
    const id = await publishedOrder(lou);
    await expect(db.update(groupOrder).set({ thresholdCents: 1 }).where(eq(groupOrder.interactionId, id))).rejects.toThrow();
    await expect(cmd.updateOrder(c(lou), id, { postalCode: "22460" })).rejects.toMatchObject({ code: "FIELD_LOCKED" });
    await cmd.updateOrder(c(lou), id, { description: "Livraison à l'écurie des Prés" });
    expect((await order(id)).description).toBe("Livraison à l'écurie des Prés");
  });

  it("prévient les membres de la zone dans leur rayon à la publication", async () => {
    const lou = await makeMember(db, "Lou_22");
    const voisin = await makeMember(db, "Voisin", "22460");
    const loin = await makeMember(db, "Loin", "38000");
    await publishedOrder(lou);
    expect(await events(voisin.id, "new_nearby")).toHaveLength(1);
    expect(await events(loin.id, "new_nearby")).toHaveLength(0);
    expect(await events(lou.id, "new_nearby")).toHaveLength(0);
  });
});

describe("parcours complet", () => {
  it("de la publication à « Terminée »", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const hugo = await makeMember(db, "Hugo.B");
    const id = await publishedOrder(lou, 12_000);

    await cmd.join(c(claire), id, 15_000);
    expect((await order(id)).status).toBe("seeking");
    await cmd.join(c(hugo), id, 9_000);
    const o = await order(id);
    expect(o).toMatchObject({ status: "franco_reached", totalCents: 36_000, participantCount: 3 });
    expect(await events(claire.id, "franco_reached")).toHaveLength(1);

    // Avant le franco on peut déclarer, l'app conseille seulement d'attendre.
    await cmd.declarePlaced(c(claire), id, 15_500);
    await cmd.declarePaid(c(claire), id);

    // Date limite : passage en « Commandes en cours ».
    const r1 = await sweep(db, afterDeadline(0));
    expect(r1.ordering).toBe(1);
    expect((await order(id)).status).toBe("ordering");
    await expect(cmd.join(c(await makeMember(db, "Tard")), id, 1000)).rejects.toMatchObject({ code: "INVALID_STATE" });

    for (const m of [lou, hugo]) {
      await cmd.declarePlaced(c(m, afterDeadline(1)), id);
      await cmd.declarePaid(c(m, afterDeadline(2)), id);
    }
    const done = await order(id);
    expect(done).toMatchObject({ status: "completed", totalCents: 36_500, placedCents: 36_500, paidCents: 36_500 });

    await expect(cmd.declareDelivered(c(claire, afterDeadline(3)), id)).rejects.toMatchObject({ code: "NOT_ALLOWED_FOR_ROLE" });
    await cmd.declareDelivered(c(lou, afterDeadline(3)), id);
    const r2 = await sweep(db, afterDeadline(11));
    expect(r2.terminated).toBe(1);
    expect((await order(id)).status).toBe("terminated");
  });
});

describe("participation", () => {
  it("demande une confirmation avant de repasser sous le franco", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const id = await publishedOrder(lou, 20_000);
    await cmd.join(c(claire), id, 20_000);
    expect((await order(id)).status).toBe("franco_reached");
    await expect(cmd.editEstimate(c(claire), id, 5_000)).rejects.toMatchObject({ code: "WOULD_DROP_BELOW_THRESHOLD", details: { missingCents: 10_000 } });
    await expect(cmd.withdraw(c(claire), id)).rejects.toMatchObject({ code: "WOULD_DROP_BELOW_THRESHOLD" });
    await cmd.withdraw(c(claire), id, true);
    expect((await order(id)).status).toBe("seeking");
    expect(await events(lou.id, "below_threshold")).toHaveLength(1);
    // Un membre retiré peut rejoindre à nouveau.
    await cmd.join(c(claire), id, 16_000);
    expect((await order(id)).status).toBe("franco_reached");
  });

  it("l'initiateur ne se retire pas ; le départ du réceptionnaire rend le rôle à l'initiateur", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const id = await publishedOrder(lou);
    await expect(cmd.withdraw(c(lou), id)).rejects.toMatchObject({ code: "NOT_ALLOWED_FOR_ROLE" });
    await cmd.join(c(claire), id, 1000);
    const { id: pid } = await cmd.proposeRole(c(lou), id, "receiver", "Claire_M");
    await cmd.answerRole(c(claire), pid, true);
    expect((await order(id)).receiverId).toBe(claire.id);
    await cmd.withdraw(c(claire), id);
    expect((await order(id)).receiverId).toBe(lou.id);
    expect(await events(lou.id, "receiver_left")).toHaveLength(1);
  });

  it("refuse un réceptionnaire hors zone et permet de transmettre le rôle d'initiateur", async () => {
    const lou = await makeMember(db, "Lou_22");
    const loin = await makeMember(db, "Loin", "38000");
    const claire = await makeMember(db, "Claire_M");
    const id = await publishedOrder(lou);
    await cmd.join(c(loin), id, 1000);
    await cmd.join(c(claire), id, 1000);
    await expect(cmd.proposeRole(c(lou), id, "receiver", "Loin")).rejects.toMatchObject({ code: "RECEIVER_OUT_OF_ZONE" });
    const { id: pid } = await cmd.proposeRole(c(lou), id, "initiator", "Claire_M");
    await cmd.answerRole(c(claire), pid, true);
    const [i] = await db.select().from(interaction).where(eq(interaction.id, id));
    expect(i!.initiatorId).toBe(claire.id);
    // L'ancien initiateur reste participant et peut désormais se retirer.
    await cmd.withdraw(c(lou), id);
  });

  it("une commande réglée ne s'annule plus", async () => {
    const lou = await makeMember(db, "Lou_22");
    const id = await publishedOrder(lou);
    await cmd.declarePlaced(c(lou), id);
    await cmd.declarePaid(c(lou), id);
    await expect(cmd.cancelMyOrder(c(lou), id, "erreur de saisie")).rejects.toMatchObject({ code: "PARTICIPATION_STATE" });
  });
});

describe("date limite et report", () => {
  it("avance la date limite seulement si l'initiateur est seul", async () => {
    const lou = await makeMember(db, "Lou_22");
    const id = await publishedOrder(lou);
    await cmd.advanceDeadline(c(lou), id, "2027-01-20");
    await cmd.join(c(await makeMember(db, "Claire_M")), id, 1000);
    await expect(cmd.advanceDeadline(c(lou), id, "2027-01-15")).rejects.toMatchObject({ code: "NOT_ALLOWED_FOR_ROLE" });
  });

  it("applique un report accepté par tous et rejette au premier refus", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const hugo = await makeMember(db, "Hugo.B");
    const id = await publishedOrder(lou);
    await cmd.join(c(claire), id, 1000);
    await cmd.join(c(hugo), id, 1000);

    const e1 = await cmd.proposeExtension(c(lou), id, "2027-02-10", "Il manque 2 personnes");
    expect(e1.applied).toBe(false);
    await cmd.voteExtension(c(claire), e1.id, true);
    expect((await cmd.voteExtension(c(hugo), e1.id, true)).status).toBe("accepted");
    const [i] = await db.select().from(interaction).where(eq(interaction.id, id));
    expect(i!.deadlineAt.toISOString()).toBe(endOfParisDay("2027-02-10").toISOString());

    const e2 = await cmd.proposeExtension(c(lou), id, "2027-02-20");
    expect((await cmd.voteExtension(c(claire), e2.id, false)).status).toBe("rejected");
    expect(await events(lou.id, "extension_rejected")).toHaveLength(1);
  });

  it("applique tout de suite le report d'un initiateur seul", async () => {
    const lou = await makeMember(db, "Lou_22");
    const id = await publishedOrder(lou);
    expect((await cmd.proposeExtension(c(lou), id, "2027-02-10")).applied).toBe(true);
  });
});

describe("tâches planifiées", () => {
  it("expire une commande sans franco ; ceux qui ont réglé reçoivent un message à part", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const id = await publishedOrder(lou);
    await cmd.join(c(claire), id, 2000);
    await cmd.declarePlaced(c(claire), id);
    await cmd.declarePaid(c(claire), id);
    expect((await sweep(db, afterDeadline(0))).expired).toBe(1);
    expect((await order(id)).status).toBe("expired");
    expect(await events(claire.id, "expired_paid")).toHaveLength(1);
    expect(await events(claire.id, "expired")).toHaveLength(0);
    expect(await events(lou.id, "expired")).toHaveLength(1);
    const parts = await db.select().from(participation).where(eq(participation.interactionId, id));
    expect(parts.every((p) => p.status === "cancelled")).toBe(true);
    expect((await order(id)).totalCents).toBe(0);
  });

  it("rappelle à J-15 seulement si publiée plus de 15 jours avant, sans doublon", async () => {
    const lou = await makeMember(db, "Lou_22");
    const id = await publishedOrder(lou);
    const j15 = new Date(deadlineAt.getTime() - 14 * 86_400_000);
    expect((await sweep(db, j15)).remindersBefore).toBe(1);
    expect((await sweep(db, at(1, j15))).remindersBefore).toBe(0);
    const late = await publishedOrder(await makeMember(db, "Hugo.B"), 1000, "2027-01-10");
    expect(late).toBeTruthy();
    expect((await sweep(db, new Date(endOfParisDay("2027-01-10").getTime() - 3 * 86_400_000))).remindersBefore).toBe(0);
    expect(id).toBeTruthy();
  });

  it("relance à J+15 puis clôture de force à J+30 et prévient le CRC", async () => {
    const crc = await makeMember(db, "CRC", "22600", { crc: true });
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const id = await publishedOrder(lou, 40_000);
    await cmd.join(c(claire), id, 1000);
    await sweep(db, afterDeadline(0));
    await cmd.declarePlaced(c(lou, afterDeadline(1)), id);
    await cmd.declarePaid(c(lou, afterDeadline(1)), id);

    const r15 = await sweep(db, afterDeadline(15));
    expect(r15.remindersAfter).toBe(1); // Claire seulement
    expect((await sweep(db, afterDeadline(16))).remindersAfter).toBe(0);

    const r30 = await sweep(db, afterDeadline(30));
    expect(r30.forcedClosed).toBe(1);
    const o = await order(id);
    expect(o.status).toBe("completed");
    expect(o.forcedClosedAt).not.toBeNull();
    const [p] = await db.select().from(participation).where(and(eq(participation.interactionId, id), eq(participation.accountId, claire.id)));
    expect(p!.status).toBe("undeclared");
    expect(await events(crc.id, "crc_forced_close")).toHaveLength(1);
    // Relancer ne refait rien.
    expect((await sweep(db, afterDeadline(31))).forcedClosed).toBe(0);
  });

  it("garde les cumuls égaux à la somme réelle", async () => {
    const lou = await makeMember(db, "Lou_22");
    const id = await publishedOrder(lou);
    await cmd.join(c(await makeMember(db, "Claire_M")), id, 4321);
    const t = await computeTotals(db, id);
    const o = await order(id);
    expect([o.totalCents, o.participantCount]).toEqual([t.totalCents, t.participantCount]);
  });
});

describe("visibilité", () => {
  it("cache les commandes d'un membre bloqué, dans les deux sens", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const id = await publishedOrder(lou);
    expect((await listNearby(db, claire.actor, T0)).map((o) => o.id)).toContain(id);
    await ownerDb.execute(sql`INSERT INTO block (blocker_id, blocked_id) VALUES (${lou.id}, ${claire.id})`);
    expect((await listNearby(db, claire.actor, T0)).map((o) => o.id)).not.toContain(id);
    await expect(getOrderView(db, claire.actor, id, T0)).rejects.toMatchObject({ status: 404 });
    await expect(cmd.join(c(claire), id, 1000)).rejects.toMatchObject({ status: 404 });
  });

  it("propose les commandes de la même zone avant d'en créer une (anti-doublon)", async () => {
    const lou = await makeMember(db, "Lou_22");
    const id = await publishedOrder(lou);
    const claire = await makeMember(db, "Claire_M", "22460");
    expect((await listSimilar(db, claire.actor, "22460", T0)).map((o) => o.id)).toEqual([id]);
    expect(await listSimilar(db, claire.actor, "38000", T0)).toEqual([]);
  });

  it("retire la commande de la vue publique 48 h après la date limite", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const id = await publishedOrder(lou);
    await sweep(db, afterDeadline(0));
    await expect(getOrderView(db, claire.actor, id, afterDeadline(1))).resolves.toBeTruthy();
    await expect(getOrderView(db, claire.actor, id, afterDeadline(3))).rejects.toMatchObject({ status: 404 });
    await expect(getOrderView(db, lou.actor, id, afterDeadline(3))).resolves.toBeTruthy();
  });
});

describe("journal", () => {
  it("trace chaque action et ne se modifie ni ne s'efface", async () => {
    const lou = await makeMember(db, "Lou_22");
    const id = await publishedOrder(lou);
    const rows = await db.select().from(auditLog).where(eq(auditLog.entityId, id));
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(["create_draft", "publish"]));
    await expect(db.update(auditLog).set({ reason: "x" }).where(eq(auditLog.entityId, id))).rejects.toThrow();
    await expect(ownerDb.delete(auditLog).where(eq(auditLog.entityId, id))).rejects.toThrow();
    await expect(ownerDb.delete(groupOrder).where(eq(groupOrder.interactionId, id))).rejects.toThrow();
  });
});
