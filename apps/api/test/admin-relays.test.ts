/**
 * Back-office, Trouver un relais : contestation tranchée par le CRC, annulation de dernière minute retirée du compteur,
 * profil public (compteurs seulement, jamais d'identité privée).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { parisHm, parisYmd, type CreateRelayBody } from "@equideos/shared";
import { buildApp } from "../src/app";
import { auditLog, block, notification } from "../src/db/schema";
import * as cmd from "../src/services/relays/commands";
import { getRelayView } from "../src/services/relays/queries";
import { makeMember, setupDb, type Member } from "./helpers";

const { db } = setupDb();
const HOUR = 3_600_000;
// Horloge réelle : l'API agit « maintenant ».
const T = Date.now();
const at = (h: number) => new Date(T + h * HOUR);
const c = (m: Member, now: Date) => ({ db, actor: m.actor, now });
const slot = (h: number) => {
  const s = at(h);
  const start = parisHm(s);
  const end = parisHm(new Date(s.getTime() + HOUR));
  // Un créneau ne passe pas minuit : vers 23 h, on le cale sur 22 h - 23 h le même jour.
  return end > start ? { date: parisYmd(s), start, end } : { date: parisYmd(s), start: "22:00", end: "23:00" };
};
const body = (): CreateRelayBody => ({
  postalCode: "22600",
  tasks: ["feed_water"],
  description: "Nourrir mes deux juments matin et soir pendant mon absence.",
  horseCount: 2,
  experience: "any",
  slots: [slot(-30)],
  acceptWarning: true,
});

let app: FastifyInstance;
beforeEach(async () => {
  app ??= await buildApp({ db, logger: false, rateLimit: false });
});
const tokenOf = async (m: Member) =>
  (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: m.email, password: "mot-de-passe-test" } })).json().token as string;
const as = (t: string) => ({
  get: (url: string) => app.inject({ method: "GET", url, headers: { authorization: `Bearer ${t}` } }),
  post: (url: string, payload: unknown) => app.inject({ method: "POST", url, payload: payload as never, headers: { authorization: `Bearer ${t}` } }),
});

/** Relais publié il y a 3 jours, confirmé, réalisé hier, contesté par le relais. */
async function contested() {
  const crc = await makeMember(db, "CRC_Equideos", "22600", { crc: true });
  const lou = await makeMember(db, "Lou_22");
  const claire = await makeMember(db, "Claire_M");
  const { id } = await cmd.createRelay(c(lou, at(-72)), body());
  const { responseId } = await cmd.respond(c(claire, at(-70)), id, { message: "Je peux passer matin et soir." });
  await cmd.selectResponse(c(lou, at(-69)), id, responseId);
  await cmd.confirm(c(claire, at(-68)), id);
  await cmd.declareDone(c(lou, at(-20)), id);
  await cmd.contest(c(claire, at(-10)), id, "Je ne suis jamais venue, c'était annulé par téléphone");
  return { crc, lou, claire, id, crcApi: as(await tokenOf(crc)) };
}

describe("contestations", () => {
  it("le CRC voit la contestation et l'accepte : la demande ne compte plus comme réalisée", async () => {
    const { lou, claire, id, crcApi } = await contested();
    expect((await getRelayView(db, lou.actor, id, at(-9))).responses![0]!.counters.relaysDone).toBe(1);
    const list = (await crcApi.get("/v1/admin/relays/contests")).json().items;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ relayId: id, initiator: { pseudo: "Lou_22" }, relay: { pseudo: "Claire_M" } });
    expect((await crcApi.get("/v1/admin/dashboard")).json().openContests).toBe(1);

    expect((await crcApi.post(`/v1/admin/relays/${id}/contest-decision`, { decision: "overturned", reason: "x" })).statusCode).toBe(400);
    expect((await crcApi.post(`/v1/admin/relays/${id}/contest-decision`, { decision: "overturned", reason: "Les deux confirment l'annulation" })).statusCode).toBe(200);
    expect((await crcApi.post(`/v1/admin/relays/${id}/contest-decision`, { decision: "upheld", reason: "Deuxième décision" })).statusCode).toBe(409);
    const v = await getRelayView(db, lou.actor, id);
    expect(v.status).toBe("closed_undeclared");
    expect(v.responses![0]!.counters.relaysDone).toBe(0);
    for (const m of [lou, claire])
      expect(await db.select().from(notification).where(and(eq(notification.accountId, m.id), eq(notification.event, "relay_contest_decided")))).toHaveLength(1);
    expect((await crcApi.get("/v1/admin/relays/contests")).json().items).toHaveLength(0);
  });

  it("réservé au CRC", async () => {
    const { claire, id } = await contested();
    const api = as(await tokenOf(claire));
    expect((await api.get("/v1/admin/relays/contests")).statusCode).toBe(403);
    expect((await api.post(`/v1/admin/relays/${id}/contest-decision`, { decision: "upheld", reason: "Je décide moi-même" })).statusCode).toBe(403);
  });
});

describe("annulations de dernière minute", () => {
  it("le CRC retire une annulation du compteur, avec motif au journal ; le membre est prévenu", async () => {
    const crc = await makeMember(db, "CRC_Equideos", "22600", { crc: true });
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const s = slot(10);
    const { id } = await cmd.createRelay(c(lou, at(0)), { ...body(), slots: [s] });
    const { responseId } = await cmd.respond(c(claire, at(0.1)), id, { message: "Je peux passer matin et soir." });
    await cmd.selectResponse(c(lou, at(0.2)), id, responseId);
    await cmd.confirm(c(claire, at(0.3)), id);
    await cmd.backOut(c(claire, at(0.4)), id, "Urgence vétérinaire chez moi");
    const crcApi = as(await tokenOf(crc));
    const items = (await crcApi.get("/v1/admin/late-cancellations")).json().items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ account: { pseudo: "Claire_M" }, kind: "relay_back_out", memberReason: "Urgence vétérinaire chez moi" });
    expect((await crcApi.get(`/v1/admin/accounts/${claire.id}`)).json().counts.lateCancellations).toBe(1);

    expect((await crcApi.post(`/v1/admin/late-cancellations/${items[0].id}/void`, { reason: "Justificatif du vétérinaire reçu" })).statusCode).toBe(200);
    expect((await crcApi.get("/v1/admin/late-cancellations")).json().items).toHaveLength(0);
    expect((await crcApi.get("/v1/admin/late-cancellations?include_voided=true")).json().items[0].voided.reason).toBe("Justificatif du vétérinaire reçu");
    expect((await crcApi.get(`/v1/admin/accounts/${claire.id}`)).json().counts.lateCancellations).toBe(0);
    const logs = await db.select().from(auditLog).where(and(eq(auditLog.entityId, claire.id), eq(auditLog.action, "late_cancellation_voided")));
    expect(logs[0]!.actorId).toBe(crc.id);
    expect(await db.select().from(notification).where(and(eq(notification.accountId, claire.id), eq(notification.event, "relay_late_voided")))).toHaveLength(1);
  });
});

describe("profil public", () => {
  it("montre pseudo, commune et compteurs ; jamais le nom, le téléphone ni le n° client ; 404 si bloqué", async () => {
    const { lou, claire } = await contested();
    const louApi = as(await tokenOf(lou));
    const res = await louApi.get("/v1/members/Claire_M");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ pseudo: "Claire_M", counters: { relaysDone: 1, lateCancellations: 0 }, isMe: false });
    expect(res.body).not.toMatch(/Prénom|"Nom"|phone|customer/);
    await db.insert(block).values({ blockerId: claire.id, blockedId: lou.id }).onConflictDoNothing();
    expect((await louApi.get("/v1/members/Claire_M")).statusCode).toBe(404);
  });
});
