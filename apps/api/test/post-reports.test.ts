/**
 * Signalement d'une annonce (relais, dépannage, Adopt my foal) : un membre qui la voit la signale une fois ;
 * le CRC la retire (dépannage, Adopt my foal) ou classe sans suite. Les messages signalés des conversations
 * privées apparaissent aussi dans la file du CRC.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { CreateFoalBody, CreateHelpBody, CreateRelayBody } from "@equideos/shared";
import { parisHm, parisYmd } from "@equideos/shared";
import { buildApp } from "../src/app";
import { notification } from "../src/db/schema";
import * as foal from "../src/services/foal/commands";
import { postFoalMessage } from "../src/services/foal/conversation";
import { getFoalView } from "../src/services/foal/queries";
import * as help from "../src/services/help/commands";
import { getHelpView } from "../src/services/help/queries";
import * as relay from "../src/services/relays/commands";
import { reportMessage } from "../src/services/conversations";
import { dashboard, listReports } from "../src/services/admin";
import { decidePostReport, listPostReports, reportPost } from "../src/services/post-reports";
import { makeMember, setupDb, T0, type Member } from "./helpers";

const { db } = setupDb();
const HOUR = 3_600_000;
const c = (m: Member, now: Date = T0) => ({ db, actor: m.actor, now });

const offer: CreateHelpBody = {
  kind: "offer",
  category: "feed",
  product: "Floconnés, sac de 20 kg",
  quantity: 10,
  unit: "bag",
  dlc: "2027-03-01",
  sealed: true,
  urgent: false,
  postalCode: "22600",
  acceptWarning: true,
};
const orphan: CreateFoalBody = {
  kind: "orphan",
  eventDate: "2027-01-02",
  sex: "female",
  colostrum: "yes",
  vetFollowed: true,
  size: "large",
  breed: "Selle français",
  travel: "i_move",
  maxDistanceKm: 150,
  description: "Pouliche née samedi, mère morte au poulinage. Nourrie au biberon toutes les deux heures.",
  postalCode: "22600",
  acceptWarning: true,
};
const slot = (h: number) => {
  const s = new Date(T0.getTime() + h * HOUR);
  return { date: parisYmd(s), start: parisHm(s), end: parisHm(new Date(s.getTime() + 2 * HOUR)) };
};
const relayBody: CreateRelayBody = {
  postalCode: "22600",
  tasks: ["feed_water"],
  description: "Nourrir mes deux juments matin et soir pendant mon absence.",
  horseCount: 2,
  experience: "comfortable",
  slots: [slot(72)],
  acceptWarning: true,
};

const events = async (accountId: string, event: string) =>
  (await db.select().from(notification).where(and(eq(notification.accountId, accountId), eq(notification.event, event)))).length;

async function people() {
  const lou = await makeMember(db, "Lou_22");
  const claire = await makeMember(db, "Claire_M");
  const hugo = await makeMember(db, "Hugo");
  const far = await makeMember(db, "Loin", "38000");
  const crc = await makeMember(db, "CRC", "22600", { crc: true });
  return { lou, claire, hugo, far, crc };
}

describe("signaler une annonce", () => {
  it("une fois par membre, jamais sa propre annonce, seulement si on la voit ; le CRC est prévenu", async () => {
    const { lou, claire, hugo, far, crc } = await people();
    const { id } = await help.createHelp(c(lou), offer);
    await expect(reportPost(c(lou), id, "sale")).rejects.toMatchObject({ code: "OWN_POST" });
    await expect(reportPost(c(far), "01900000-0000-7000-8000-000000000000", "sale")).rejects.toMatchObject({ status: 404 });
    await reportPost(c(claire), id, "sale");
    await expect(reportPost(c(claire), id, "scam")).rejects.toMatchObject({ code: "ALREADY_REPORTED" });
    await reportPost(c(hugo), id, "other", "Annonce en double avec une autre");
    expect(await events(crc.id, "crc_post_reported")).toBe(2);

    const open = await listPostReports(db, { open: true });
    expect(open).toHaveLength(2);
    expect(open[0]).toMatchObject({ service: "help", reasonLabel: expect.any(String), reports: 2, canRemove: true, title: "Floconnés, sac de 20 kg" });
    expect((await dashboard(db)).openPostReports).toBe(2);
  });

  it("classer sans suite ne touche pas l'annonce ; retirer traite tous les signalements de l'annonce", async () => {
    const { lou, claire, hugo, crc } = await people();
    const { id } = await help.createHelp(c(lou), offer);
    await reportPost(c(claire), id, "off_topic");
    await reportPost(c(hugo), id, "forbidden_product");
    const [first, second] = await listPostReports(db, { open: true });
    await decidePostReport(c(crc), first!.id, "dismiss", "Annonce conforme");
    await expect(decidePostReport(c(crc), first!.id, "dismiss", "Encore")).rejects.toMatchObject({ code: "ALREADY_HANDLED" });
    expect((await getHelpView(db, claire.actor, id, T0)).status).toBe("open");

    await expect(decidePostReport(c(lou), second!.id, "remove", "Pas le droit")).rejects.toMatchObject({ status: 403 });
    await decidePostReport(c(crc), second!.id, "remove", "Produit interdit à l'échange");
    expect(await listPostReports(db, { open: true })).toHaveLength(0);
    const handled = await listPostReports(db, { open: false });
    expect(handled.map((r) => r.decision).sort()).toEqual(["dismissed", "removed"]);
    expect(await events(lou.id, "help_moderation")).toBe(1);
  });

  it("Adopt my foal : retrait par le CRC ; relais : classement seulement", async () => {
    const { lou, claire, crc } = await people();
    const f = await foal.createFoal(c(lou), orphan);
    await reportPost(c(claire), f.id, "sale", undefined);
    const [r] = await listPostReports(db, { open: true });
    expect(r).toMatchObject({ service: "adopt_my_foal", title: "Poulain orphelin" });
    await decidePostReport(c(crc), r!.id, "remove", "Vente déguisée");
    expect((await getFoalView(db, lou.actor, f.id, T0)).status).toBe("removed");

    const rl = await relay.createRelay(c(lou), relayBody);
    await reportPost(c(claire), rl.id, "inappropriate");
    const [rr] = await listPostReports(db, { open: true });
    expect(rr).toMatchObject({ service: "relay", canRemove: false });
    await expect(decidePostReport(c(crc), rr!.id, "remove", "Retrait")).rejects.toMatchObject({ code: "REMOVE_NOT_AVAILABLE" });
    await decidePostReport(c(crc), rr!.id, "dismiss", "Appel passé, tout va bien");
  });

  it("un message signalé dans une conversation privée apparaît dans la file du CRC", async () => {
    const { lou, claire } = await people();
    const f = await foal.createFoal(c(lou), orphan);
    const { responseId } = await foal.respondFoal(c(claire), f.id, "Ma jument a perdu son poulain hier, elle a du lait.");
    const m = await postFoalMessage(c(lou), f.id, responseId, "Message déplacé");
    await reportMessage(c(claire), m.id, "Propos insultants");
    const [r] = await listReports(db, { open: true });
    expect(r).toMatchObject({ service: "adopt_my_foal", order: { ecCode: null } });
  });
});

describe("API", () => {
  let app: FastifyInstance;
  beforeEach(async () => {
    app ??= await buildApp({ db, logger: false, rateLimit: false });
  });
  it("POST /v1/posts/:id/report et le back-office", async () => {
    const { lou, claire, crc } = await people();
    const login = async (m: Member) =>
      (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: m.email, password: "mot-de-passe-test" } })).json().token as string;
    const h = (t: string) => ({ authorization: `Bearer ${t}` });
    const { id } = await help.createHelp(c(lou), { ...offer, urgent: false });
    const claireT = await login(claire);
    const bad = await app.inject({ method: "POST", url: `/v1/posts/${id}/report`, headers: h(claireT), payload: { reason: "other" } });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({ method: "POST", url: `/v1/posts/${id}/report`, headers: h(claireT), payload: { reason: "scam" } });
    expect(ok.statusCode).toBe(201);
    const crcT = await login(crc);
    expect((await app.inject({ method: "GET", url: "/v1/admin/post-reports", headers: h(claireT) })).statusCode).toBe(403);
    const list = (await app.inject({ method: "GET", url: "/v1/admin/post-reports", headers: h(crcT) })).json().items;
    expect(list).toHaveLength(1);
    const res = await app.inject({ method: "POST", url: `/v1/admin/post-reports/${list[0].id}/decision`, headers: h(crcT), payload: { decision: "dismiss", reason: "Annonce conforme" } });
    expect(res.statusCode).toBe(200);
  });
});
