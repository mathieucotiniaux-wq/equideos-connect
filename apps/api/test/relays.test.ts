/**
 * Trouver un relais : publication et ses limites, réponses invisibles entre candidats, sélection puis confirmation,
 * échéances automatiques, désistement et annulation de dernière minute, conversation privée, carte.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { parisHm, parisYmd, type CreateRelayBody } from "@equideos/shared";
import { buildApp } from "../src/app";
import { block, lateCancellation, notification } from "../src/db/schema";
import { relaySweep } from "../src/jobs/relay-sweep";
import * as cmd from "../src/services/relays/commands";
import { getRelayView, listMyRelays, listRelaysNearby, relayMapItems } from "../src/services/relays/queries";
import { listPrivateMessages, listRelayConversations, postPrivateMessage } from "../src/services/relays/conversation";
import { makeMember, setupDb, T0, type Member } from "./helpers";

const { db } = setupDb();
const HOUR = 3_600_000;
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);
const c = (m: Member, now: Date = T0) => ({ db, actor: m.actor, now });

/** Un créneau qui commence dans `h` heures et dure `len` heures (heure de Paris). */
const slot = (h: number, len = 1) => {
  const s = at(h);
  const e = new Date(s.getTime() + len * HOUR);
  return { date: parisYmd(s), start: parisHm(s), end: parisHm(e) };
};

const body = (over: Partial<CreateRelayBody> = {}): CreateRelayBody => ({
  postalCode: "22600",
  tasks: ["feed_water", "paddock"],
  description: "Nourrir mes deux juments matin et soir pendant mon absence.",
  horseCount: 2,
  experience: "comfortable",
  slots: [slot(72), slot(96)],
  acceptWarning: true,
  ...over,
});

async function scenario(over: Partial<CreateRelayBody> = {}) {
  const lou = await makeMember(db, "Lou_22");
  const claire = await makeMember(db, "Claire_M");
  const hugo = await makeMember(db, "Hugo");
  const voisin = await makeMember(db, "Voisin");
  const { id } = await cmd.createRelay(c(lou), body(over));
  return { lou, claire, hugo, voisin, id };
}

const events = async (accountId: string, event: string) =>
  (await db.select().from(notification).where(and(eq(notification.accountId, accountId), eq(notification.event, event)))).length;

describe("publication", () => {
  it("vérifie les créneaux : 2 h minimum avant le premier, pas de chevauchement, 30 jours au plus", async () => {
    const lou = await makeMember(db, "Lou_22");
    await expect(cmd.createRelay(c(lou), body({ slots: [slot(1)] }))).rejects.toMatchObject({ code: "SLOT_TOO_SOON" });
    await expect(cmd.createRelay(c(lou), body({ slots: [slot(72, 3), slot(73)] }))).rejects.toMatchObject({ code: "SLOT_OVERLAP" });
    await expect(cmd.createRelay(c(lou), body({ slots: [slot(72), slot(72 + 31 * 24)] }))).rejects.toMatchObject({ code: "SLOT_SPAN" });
  });

  it("limite à 3 demandes en cours par membre et avertit si le texte évoque un acte exclu", async () => {
    const lou = await makeMember(db, "Lou_22");
    const r = await cmd.createRelay(c(lou), body({ description: "Faire l'injection du soir à ma jument, merci beaucoup." }));
    expect(r.warnings).toContain("injection");
    await cmd.createRelay(c(lou), body());
    await cmd.createRelay(c(lou), body());
    await expect(cmd.createRelay(c(lou), body())).rejects.toMatchObject({ code: "RELAY_LIMIT" });
  });

  it("apparaît près de chez les voisins, pas chez un membre bloqué ; urgent si le premier créneau est sous 48 h", async () => {
    const { id, lou, claire, voisin } = await scenario({ slots: [slot(20)] });
    await db.insert(block).values({ blockerId: voisin.id, blockedId: lou.id });
    expect(await listRelaysNearby(db, voisin.actor, T0)).toHaveLength(0);
    await expect(getRelayView(db, voisin.actor, id, T0)).rejects.toMatchObject({ status: 404 });
    const near = await listRelaysNearby(db, claire.actor, T0);
    expect(near.map((r) => r.id)).toEqual([id]);
    expect(near[0]!.urgent).toBe(true);
  });

  it("alerte de proximité seulement pour les membres qui l'ont activée", async () => {
    const claire = await makeMember(db, "Claire_M");
    const hugo = await makeMember(db, "Hugo");
    await db.execute(sql`INSERT INTO notification_preference (account_id, service, event, push, email) VALUES (${claire.id}, 'relay', 'relay_urgent_nearby', true, false)`);
    const lou = await makeMember(db, "Lou_22");
    await cmd.createRelay(c(lou), body({ slots: [slot(20)] }));
    expect(await events(claire.id, "relay_urgent_nearby")).toBe(1);
    expect(await events(hugo.id, "relay_urgent_nearby")).toBe(0);
  });
});

describe("réponses, sélection, confirmation", () => {
  it("chemin complet : les candidats ne se voient pas, le relais confirme, la demande quitte la carte", async () => {
    const { lou, claire, hugo, id } = await scenario();
    await cmd.respond(c(claire, at(1)), id, { message: "Je peux passer matin et soir, j'habite à côté." });
    await cmd.respond(c(hugo, at(2)), id, { message: "Disponible pour le premier créneau seulement." });
    expect(await events(lou.id, "relay_response")).toBe(2);

    const forLou = await getRelayView(db, lou.actor, id, at(3));
    expect(forLou.status).toBe("responses_received");
    expect(forLou.responses!.map((r) => r.pseudo)).toEqual(["Claire_M", "Hugo"]);
    const forClaire = await getRelayView(db, claire.actor, id, at(3));
    expect(forClaire.responses).toBeNull();
    expect(JSON.stringify(forClaire)).not.toContain("Hugo");

    const claireResponse = forLou.responses![0]!.id;
    await cmd.selectResponse(c(lou, at(4)), id, claireResponse);
    expect(await events(claire.id, "relay_selected")).toBe(1);
    expect((await getRelayView(db, claire.actor, id, at(4))).allowedActions).toEqual(expect.arrayContaining(["confirm", "decline"]));
    await cmd.confirm(c(claire, at(5)), id);

    const done = await getRelayView(db, lou.actor, id, at(5));
    expect(done.status).toBe("confirmed");
    expect(done.responses!.find((r) => r.pseudo === "Hugo")!.status).toBe("not_retained");
    expect(await events(hugo.id, "relay_not_retained")).toBe(1);
    expect((await listRelaysNearby(db, (await makeMember(db, "Autre")).actor, at(5))).length).toBe(0);
    expect((await relayMapItems(db, hugo.actor, [-5, 47, -1, 49], at(5))).length).toBe(0);

    // Message système dans la conversation privée : l'adresse se donne ici, jamais dans un champ.
    const msgs = await listPrivateMessages(db, claire.actor, id, claireResponse, {}, at(5));
    expect(msgs.items.at(-1)!.body).toContain("adresse exacte");

    await expect(cmd.declareDone(c(lou, at(6)), id)).rejects.toMatchObject({ code: "NOT_STARTED" });
    await cmd.declareDone(c(lou, at(73)), id);
    expect((await getRelayView(db, claire.actor, id, at(73))).allowedActions).toContain("contest");
    expect((await getRelayView(db, lou.actor, id, at(74))).responses!.find((r) => r.pseudo === "Claire_M")!.counters.relaysDone).toBe(1);
  });

  it("le candidat retenu qui ne confirme pas à temps rouvre la demande (24 h ou avant le premier créneau)", async () => {
    const { lou, claire, id } = await scenario();
    const { responseId } = await cmd.respond(c(claire, at(1)), id, { message: "Je peux passer matin et soir." });
    await cmd.selectResponse(c(lou, at(2)), id, responseId);
    expect((await relaySweep(db, at(20))).confirmTimeouts).toBe(0);
    expect((await relaySweep(db, at(27))).confirmTimeouts).toBe(1);
    const v = await getRelayView(db, lou.actor, id, at(27));
    expect(v.status).toBe("responses_received");
    expect(v.responses![0]!.status).toBe("sent");
    expect(await events(lou.id, "relay_declined")).toBe(1);
    await expect(cmd.confirm(c(claire, at(28)), id)).rejects.toMatchObject({ status: 409 });
  });

  it("retirer sa réponse ramène la demande en Publiée ; on peut répondre de nouveau", async () => {
    const { lou, claire, id } = await scenario();
    await cmd.respond(c(claire, at(1)), id, { message: "Je peux passer matin et soir." });
    await cmd.withdrawResponse(c(claire, at(2)), id);
    expect((await getRelayView(db, lou.actor, id, at(2))).status).toBe("published");
    await cmd.respond(c(claire, at(3)), id, { message: "Finalement je suis libre, je peux venir." });
    expect((await getRelayView(db, lou.actor, id, at(3))).status).toBe("responses_received");
  });

  it("modifier les créneaux prévient les candidats ; impossible une fois quelqu'un retenu", async () => {
    const { lou, claire, id } = await scenario();
    const { responseId } = await cmd.respond(c(claire, at(1)), id, { message: "Je peux passer matin et soir." });
    await cmd.updateRelay(c(lou, at(2)), id, { slots: [slot(80)] });
    expect((await getRelayView(db, claire.actor, id, at(2))).me!.needsReview).toBe(true);
    expect(await events(claire.id, "relay_changed")).toBe(1);
    await cmd.updateRelay(c(lou, at(2)), id, { description: "Nourrir mes deux juments, foin à volonté au râtelier." });
    expect(await events(claire.id, "relay_changed")).toBe(1);
    await cmd.selectResponse(c(lou, at(3)), id, responseId);
    await expect(cmd.updateRelay(c(lou, at(3)), id, { horseCount: 3 })).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
});

describe("désistement, annulation, échéances", () => {
  async function confirmed() {
    const s = await scenario();
    const { responseId } = await cmd.respond(c(s.claire, at(1)), s.id, { message: "Je peux passer matin et soir." });
    await cmd.respond(c(s.hugo, at(1)), s.id, { message: "Je suis disponible aussi." });
    await cmd.selectResponse(c(s.lou, at(2)), s.id, responseId);
    await cmd.confirm(c(s.claire, at(3)), s.id);
    return { ...s, responseId };
  }

  it("désistement de dernière minute : compté, la demande rouvre et les autres candidats reviennent", async () => {
    const { lou, claire, hugo, id } = await confirmed();
    await cmd.backOut(c(claire, at(60)), id, "Ma voiture est en panne");
    const v = await getRelayView(db, lou.actor, id, at(60));
    expect(v.status).toBe("responses_received");
    expect(v.responses!.find((r) => r.pseudo === "Hugo")!.status).toBe("sent");
    expect(await events(lou.id, "relay_backed_out")).toBe(1);
    expect(await events(hugo.id, "relay_reopened")).toBe(1);
    const late = await db.select().from(lateCancellation).where(eq(lateCancellation.accountId, claire.id));
    expect(late).toHaveLength(1);
    expect(v.responses!.find((r) => r.pseudo === "Claire_M")!.counters.lateCancellations).toBe(1);
  });

  it("désistement plus de 24 h avant : pas compté", async () => {
    const { claire, id } = await confirmed();
    await cmd.backOut(c(claire, at(10)), id, "Empêchement familial");
    expect(await db.select().from(lateCancellation).where(eq(lateCancellation.accountId, claire.id))).toHaveLength(0);
  });

  it("annulation par l'initiateur : motif envoyé à tous, conversation du relais encore ouverte", async () => {
    const { lou, claire, id, responseId } = await confirmed();
    await cmd.cancelRelay(c(lou, at(10)), id, "Je ne pars plus finalement");
    expect(await events(claire.id, "relay_cancelled")).toBe(1);
    const v = await getRelayView(db, claire.actor, id, at(10));
    expect(v.status).toBe("cancelled");
    expect(v.me!.conversation.canWrite).toBe(true);
    await postPrivateMessage(c(claire, at(11)), id, responseId, "Pas de souci, une autre fois !");
  });

  it("expire à la fin du dernier créneau sans relais ; clôture sans déclaration 7 jours après sinon", async () => {
    const s = await scenario();
    await cmd.respond(c(s.claire, at(1)), s.id, { message: "Je peux passer matin et soir." });
    expect((await relaySweep(db, at(98))).expired).toBe(1);
    expect((await getRelayView(db, s.lou.actor, s.id, at(98))).status).toBe("expired");
    expect(await events(s.claire.id, "relay_expired")).toBe(1);

    const other = await cmd.createRelay(c(s.hugo), body());
    const r = await cmd.respond(c(s.voisin, at(1)), other.id, { message: "Je peux passer matin et soir." });
    await cmd.selectResponse(c(s.hugo, at(2)), other.id, r.responseId);
    await cmd.confirm(c(s.voisin, at(3)), other.id);
    expect((await relaySweep(db, at(98 + 24))).closedUndeclared).toBe(0);
    expect((await relaySweep(db, at(98 + 8 * 24))).closedUndeclared).toBe(1);
  });

  it("rappels : sans réponse après 24 h, veille du premier créneau (une seule fois)", async () => {
    const { lou, id } = await scenario();
    await relaySweep(db, at(25));
    await relaySweep(db, at(26));
    const rows = await db.select().from(notification).where(and(eq(notification.accountId, lou.id), eq(notification.event, "relay_reminders")));
    expect(rows.map((r) => (r.payload as { kind: string }).kind)).toEqual(["no_response"]);
    expect(id).toBeTruthy();
  });
});

describe("conversation privée", () => {
  it("réservée à l'initiateur et au candidat ; un autre candidat ou un voisin reçoit 404", async () => {
    const { lou, claire, hugo, voisin, id } = await scenario();
    const a = await cmd.respond(c(claire, at(1)), id, { message: "Je peux passer matin et soir." });
    await cmd.respond(c(hugo, at(1)), id, { message: "Je suis disponible aussi." });
    await postPrivateMessage(c(lou, at(2)), id, a.responseId, "Bonjour, vous avez déjà soigné des chevaux ?");
    expect((await listPrivateMessages(db, claire.actor, id, a.responseId, {}, at(2))).items.at(-1)!.body).toContain("Bonjour");
    for (const m of [hugo, voisin]) await expect(listPrivateMessages(db, m.actor, id, a.responseId, {}, at(2))).rejects.toMatchObject({ status: 404 });
    expect(await events(claire.id, "relay_message")).toBe(1);
    const convs = await listRelayConversations(db, claire.actor, at(2));
    expect(convs).toHaveLength(1);
    expect(convs[0]!.otherPseudo).toBe("Lou_22");
    await cmd.withdrawResponse(c(claire, at(3)), id);
    await expect(postPrivateMessage(c(claire, at(3)), id, a.responseId, "Encore moi")).rejects.toMatchObject({ code: "CONVERSATION_CLOSED" });
  });
});

describe("API", () => {
  let app: FastifyInstance;
  beforeEach(async () => {
    app ??= await buildApp({ db, logger: false, rateLimit: false });
  });

  it("publie, répond et montre la demande sur la carte avec le service « relay »", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const tok = async (m: Member) =>
      (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: m.email, password: "mot-de-passe-test" } })).json().token as string;
    const h = (t: string) => ({ authorization: `Bearer ${t}` });
    const tl = await tok(lou);
    const tc = await tok(claire);
    const soon = (h0: number) => {
      const s = new Date(Date.now() + h0 * HOUR);
      const e = new Date(s.getTime() + HOUR);
      return { date: parisYmd(s), start: parisHm(s), end: parisHm(e) };
    };
    const created = await app.inject({ method: "POST", url: "/v1/relays", headers: h(tl), payload: { ...body(), slots: [soon(50)] } });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    expect((await app.inject({ method: "POST", url: "/v1/relays", headers: h(tl), payload: { ...body(), acceptWarning: false } })).statusCode).toBe(400);
    const res = await app.inject({ method: "POST", url: `/v1/relays/${id}/responses`, headers: h(tc), payload: { message: "Je peux passer, j'habite à côté." } });
    expect(res.statusCode).toBe(201);
    expect(res.json().me.status).toBe("sent");
    const map = await app.inject({ method: "GET", url: "/v1/map?bbox=-3.5,47.8,-2.1,48.6", headers: h(tc) });
    const items = map.json().groups.flatMap((g: { items: { service: string }[] }) => g.items);
    expect(items.some((i: { service: string }) => i.service === "relay")).toBe(true);
    const mine = await app.inject({ method: "GET", url: "/v1/relays?scope=mine", headers: h(tc) });
    expect(mine.json().items[0].me.response).toBe("sent");
    expect((await listMyRelays(db, lou.actor)).length).toBe(1);
  });
});
