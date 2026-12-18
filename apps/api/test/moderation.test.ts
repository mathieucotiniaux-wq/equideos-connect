/**
 * Décisions de modération et contestations (CGU « Contester une décision », DSA art. 17 et 20) : chaque décision
 * est enregistrée avec son motif, contestable 6 mois, réexaminée par une autre personne que celle qui a décidé.
 */
import { afterAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { CreateHelpBody } from "@equideos/shared";
import { buildApp } from "../src/app";
import { account, notification } from "../src/db/schema";
import * as help from "../src/services/help/commands";
import { dashboard, decideAccount } from "../src/services/admin";
import { contestDecision, decideContestation, listModeration, listMyDecisions, recordContestForMember } from "../src/services/moderation";
import { DAY, makeMember, setupDb, T0, type Member } from "./helpers";

const { db } = setupDb();
const at = (days: number) => new Date(T0.getTime() + days * DAY);
const c = (m: Member, now: Date = T0) => ({ db, actor: m.actor, now });
const offer: CreateHelpBody = {
  kind: "offer",
  category: "feed",
  product: "Floconnés, sac de 20 kg",
  quantity: 4,
  unit: "bag",
  dlc: "2027-03-01",
  sealed: true,
  urgent: false,
  postalCode: "22600",
  acceptWarning: true,
};
const events = async (accountId: string, event: string) =>
  (await db.select().from(notification).where(and(eq(notification.accountId, accountId), eq(notification.event, event)))).length;

async function people() {
  const lou = await makeMember(db, "Lou_22");
  const crc1 = await makeMember(db, "CRC_Un", "22600", { crc: true });
  const crc2 = await makeMember(db, "CRC_Deux", "22600", { crc: true });
  return { lou, crc1, crc2 };
}

let app: FastifyInstance | undefined;
afterAll(async () => app?.close());

describe("décisions de modération", () => {
  it("un retrait d'annonce est enregistré, contestable, et réexaminé par une autre personne", async () => {
    const { lou, crc1, crc2 } = await people();
    const { id } = await help.createHelp(c(lou), offer);
    await help.moderateHelp(c(crc1, at(1)), id, "remove", "Produit entamé selon la photo");

    const [d] = await listMyDecisions(db, lou.id, at(2));
    expect(d).toMatchObject({ kind: "help_removed", reason: "Produit entamé selon la photo", canContest: true, status: "decided" });

    const contested = await contestDecision(c(lou, at(2)), d!.id, "Le sac est fermé, la photo montre un autre sac.");
    expect(contested).toMatchObject({ status: "contested", canContest: false, contest: { channel: "app" } });
    await expect(contestDecision(c(lou, at(2)), d!.id, "Je conteste encore une fois.")).rejects.toMatchObject({ code: "ALREADY_CONTESTED" });
    expect(await events(crc2.id, "crc_moderation_contested")).toBe(1);
    expect((await dashboard(db)).openModerationContests).toBe(1);

    // La personne qui a décidé ne réexamine pas.
    expect((await listModeration(c(crc1), "open"))[0]).toMatchObject({ ownDecision: true, subject: { pseudo: "Lou_22" } });
    await expect(decideContestation(c(crc1, at(3)), d!.id, "maintained", "Je maintiens")).rejects.toMatchObject({ code: "SAME_REVIEWER" });

    await decideContestation(c(crc2, at(3)), d!.id, "maintained", "La photo montre un sac ouvert");
    expect((await listMyDecisions(db, lou.id, at(4)))[0]).toMatchObject({ status: "maintained", answer: { reason: "La photo montre un sac ouvert" } });
    expect(await events(lou.id, "moderation_contest_decided")).toBe(1);
    await expect(decideContestation(c(crc2, at(3)), d!.id, "reversed", "Finalement non")).rejects.toMatchObject({ code: "ALREADY_DECIDED" });
  });

  it("un autre membre ne voit ni ne conteste la décision ; le délai de 6 mois est respecté", async () => {
    const { lou, crc1 } = await people();
    const claire = await makeMember(db, "Claire_M");
    const { id } = await help.createHelp(c(lou), offer);
    await help.moderateHelp(c(crc1), id, "remove", "Annonce en double");
    const [d] = await listMyDecisions(db, lou.id, T0);
    expect(await listMyDecisions(db, claire.id)).toEqual([]);
    await expect(contestDecision(c(claire), d!.id, "Ce n'est pas mon annonce mais bon.")).rejects.toMatchObject({ status: 404 });
    await expect(contestDecision(c(lou, at(185)), d!.id, "Je découvre la décision bien tard.")).rejects.toMatchObject({ code: "CONTEST_CLOSED" });
    expect((await listMyDecisions(db, lou.id, at(185)))[0]!.canContest).toBe(false);
  });

  it("un compte suspendu conteste depuis l'app ; l'annulation réactive le compte", async () => {
    const { lou, crc1, crc2 } = await people();
    await decideAccount(c(crc1, at(1)), lou.id, "suspended", "Messages insultants répétés");
    app ??= await buildApp({ db, logger: false, rateLimit: false });
    const token = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: lou.email, password: "mot-de-passe-test" } })).json().token;
    const h = { authorization: `Bearer ${token}` };
    const list = (await app.inject({ method: "GET", url: "/v1/me/decisions", headers: h })).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ kind: "account_suspended", label: "Compte suspendu" });
    const res = await app.inject({ method: "POST", url: `/v1/me/decisions/${list.items[0].id}/contest`, headers: h, payload: { text: "Je reconnais un message, pas les autres." } });
    expect(res.statusCode).toBe(200);

    await decideContestation(c(crc2, at(2)), list.items[0].id, "reversed", "Un seul message en cause : avertissement");
    const [a] = await db.select().from(account).where(eq(account.id, lou.id));
    expect(a!.status).toBe("validated");
  });

  it("le CRC saisit une contestation reçue par téléphone pour un compte fermé", async () => {
    const { lou, crc1, crc2 } = await people();
    await decideAccount(c(crc1, at(1)), lou.id, "banned", "Vente de médicaments");
    const [row] = await listModeration(c(crc2), "all");
    expect(row).toMatchObject({ kind: "account_banned", contest: null });
    await recordContestForMember(c(crc2, at(2)), row!.id, "Appel du membre : il conteste avoir vendu quoi que ce soit.", "phone");
    expect((await listModeration(c(crc2), "open"))[0]).toMatchObject({ contest: { channel: "phone" } });
    // Un membre ne peut pas accéder au back-office.
    await expect(listModeration(c(lou), "open")).rejects.toMatchObject({ status: 403 });
  });
});
