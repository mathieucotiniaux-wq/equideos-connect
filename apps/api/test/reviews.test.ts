/**
 * Avis entre membres : seulement après un échange abouti, 14 jours pour écrire, publication quand les deux ont
 * écrit ou à la fin des 14 jours, affichage 36 mois, une réponse, signalement au CRC qui peut masquer.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { CreateFoalBody, CreateHelpBody } from "@equideos/shared";
import { buildApp } from "../src/app";
import { notification } from "../src/db/schema";
import * as foal from "../src/services/foal/commands";
import * as help from "../src/services/help/commands";
import { dashboard } from "../src/services/admin";
import { decideReviewReport, listMemberReviews, listPendingReviews, listReviewReports, replyReview, reportReview, writeReview } from "../src/services/reviews";
import { makeMember, setupDb, T0, type Member } from "./helpers";

const { db } = setupDb();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(T0.getTime() + ms);
const c = (m: Member, now: Date = T0) => ({ db, actor: m.actor, now });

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
const events = async (accountId: string, event: string) =>
  (await db.select().from(notification).where(and(eq(notification.accountId, accountId), eq(notification.event, event)))).length;

/** Lou publie un orphelin, Claire répond, Lou propose, Claire accepte : mise en relation à T0 + 2 h. */
async function matched() {
  const lou = await makeMember(db, "Lou_22");
  const claire = await makeMember(db, "Claire_M");
  const hugo = await makeMember(db, "Hugo");
  const crc = await makeMember(db, "CRC", "22600", { crc: true });
  const { id } = await foal.createFoal(c(lou), orphan);
  const { responseId } = await foal.respondFoal(c(claire, at(HOUR)), id, "Ma jument a perdu son poulain hier, elle a du lait.");
  await foal.proposeFoal(c(lou, at(HOUR)), id, responseId);
  await foal.acceptFoalProposal(c(claire, at(2 * HOUR)), id);
  return { lou, claire, hugo, crc, id };
}

describe("qui peut écrire", () => {
  it("seulement les deux membres d'un échange abouti, une fois, pendant 14 jours", async () => {
    const { lou, claire, hugo, id } = await matched();
    const { id: other } = await foal.createFoal(c(hugo), orphan);
    await expect(writeReview(c(lou, at(DAY)), other, hugo.id, "Pas d'échange entre nous.")).rejects.toMatchObject({ status: 404 });
    await expect(writeReview(c(hugo, at(DAY)), id, lou.id, "Je n'ai pas participé à cet échange.")).rejects.toMatchObject({ status: 404 });
    expect(await listPendingReviews(db, lou.actor, at(DAY))).toMatchObject([{ interactionId: id, service: "adopt_my_foal", subject: { pseudo: "Claire_M" }, theyWrote: false }]);
    await writeReview(c(lou, at(DAY)), id, claire.id, "Très réactive, la jument a tout de suite adopté la pouliche.");
    await expect(writeReview(c(lou, at(DAY)), id, claire.id, "Deuxième avis pour la même chose.")).rejects.toMatchObject({ code: "ALREADY_REVIEWED" });
    expect(await listPendingReviews(db, lou.actor, at(DAY))).toHaveLength(0);
    expect(await listPendingReviews(db, claire.actor, at(DAY))).toMatchObject([{ theyWrote: true }]);
    await expect(writeReview(c(claire, at(15 * DAY)), id, lou.id, "Trop tard pour écrire celui-ci.")).rejects.toMatchObject({ code: "REVIEW_CLOSED" });
    expect(await listPendingReviews(db, claire.actor, at(15 * DAY))).toHaveLength(0);
  });

  it("dépannage résolu : l'initiateur et chaque membre retenu", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const hugo = await makeMember(db, "Hugo");
    const o = await help.createHelp(c(lou), offer);
    const { responseId: rc } = await help.respondHelp(c(claire), o.id, { message: "Je prends trois sacs, merci beaucoup !" });
    await help.respondHelp(c(hugo), o.id, { message: "Deux sacs pour moi si possible." });
    await help.retainHelpResponse(c(lou), o.id, rc);
    expect(await listPendingReviews(db, lou.actor, at(HOUR))).toHaveLength(0);
    await help.resolveHelp(c(lou, at(HOUR)), o.id);
    expect((await listPendingReviews(db, lou.actor, at(2 * HOUR))).map((p) => p.subject.pseudo)).toEqual(["Claire_M"]);
    expect(await listPendingReviews(db, hugo.actor, at(2 * HOUR))).toHaveLength(0);
  });
});

describe("publication", () => {
  it("cachée tant que l'autre n'a pas écrit ; publiée ensemble quand les deux ont écrit", async () => {
    const { lou, claire, id } = await matched();
    const r1 = await writeReview(c(lou, at(DAY)), id, claire.id, "Très réactive, la jument a tout de suite adopté la pouliche.");
    expect(r1.published).toBe(false);
    expect(await events(claire.id, "review_received")).toBe(1);
    expect(await listMemberReviews(db, claire.id, lou.id, at(DAY))).toHaveLength(0);
    const r2 = await writeReview(c(claire, at(2 * DAY)), id, lou.id, "Échange simple et clair, merci pour la confiance.");
    expect(r2.published).toBe(true);
    expect(await events(lou.id, "review_published")).toBe(1);
    expect(await listMemberReviews(db, claire.id, lou.id, at(2 * DAY))).toMatchObject([{ author: "Lou_22", service: "adopt_my_foal", canReply: false }]);
    expect(await listMemberReviews(db, lou.id, lou.id, at(2 * DAY))).toMatchObject([{ author: "Claire_M", canReply: true, canReport: true }]);
  });

  it("publiée seule au bout des 14 jours ; visible 36 mois", async () => {
    const { lou, claire, id } = await matched();
    await writeReview(c(lou, at(DAY)), id, claire.id, "Très réactive, la jument a tout de suite adopté la pouliche.");
    expect(await listMemberReviews(db, claire.id, claire.id, at(13 * DAY))).toHaveLength(0);
    expect(await listMemberReviews(db, claire.id, claire.id, at(15 * DAY))).toHaveLength(1);
    expect(await listMemberReviews(db, claire.id, claire.id, at(14 * DAY + 35 * 30 * DAY))).toHaveLength(1);
    expect(await listMemberReviews(db, claire.id, claire.id, at(14 * DAY + 37 * 31 * DAY))).toHaveLength(0);
  });
});

describe("réponse et signalement", () => {
  it("la personne visée répond une fois ; signale ; le CRC masque avec motif", async () => {
    const { lou, claire, hugo, crc, id } = await matched();
    const { id: rid } = await writeReview(c(lou, at(DAY)), id, claire.id, "Pas très ponctuelle, mais la jument était bien.");
    const t = at(15 * DAY);
    await expect(replyReview(c(claire, at(2 * DAY)), rid, "Pas encore publié, je ne peux pas répondre.")).rejects.toMatchObject({ status: 404 });
    await expect(replyReview(c(hugo, t), rid, "Je ne suis pas concerné par cet avis.")).rejects.toMatchObject({ status: 404 });
    await replyReview(c(claire, t), rid, "J'avais prévenu de mon retard par message.");
    await expect(replyReview(c(claire, t), rid, "Une deuxième réponse, refusée.")).rejects.toMatchObject({ code: "ALREADY_REPLIED" });
    expect(await events(lou.id, "review_replied")).toBe(1);
    expect((await listMemberReviews(db, claire.id, hugo.id, t))[0]).toMatchObject({ reply: { body: "J'avais prévenu de mon retard par message." } });

    await reportReview(c(claire, t), rid, "Avis injuste, je conteste");
    await expect(reportReview(c(claire, t), rid, "Encore une fois")).rejects.toMatchObject({ code: "ALREADY_REPORTED" });
    expect(await events(crc.id, "crc_review_reported")).toBe(1);
    expect((await dashboard(db)).openReviewReports).toBe(1);
    const [rep] = await listReviewReports(db, { open: true });
    expect(rep).toMatchObject({ id: rid, author: { pseudo: "Lou_22" }, subject: { pseudo: "Claire_M" } });
    await expect(decideReviewReport(c(lou, t), rid, "hide", "Je masque")).rejects.toMatchObject({ status: 403 });
    await decideReviewReport(c(crc, t), rid, "hide", "Propos sans lien avec l'échange");
    expect(await listMemberReviews(db, claire.id, hugo.id, t)).toHaveLength(0);
    expect(await events(lou.id, "review_hidden")).toBe(1);
    expect(await listReviewReports(db, { open: false })).toMatchObject([{ decision: "hidden" }]);
  });
});

describe("API", () => {
  let app: FastifyInstance;
  beforeEach(async () => {
    app ??= await buildApp({ db, logger: false, rateLimit: false });
  });
  it("profil public avec avis, routes membres et back-office", async () => {
    const { lou, claire, crc } = await matched();
    const login = async (m: Member) =>
      (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: m.email, password: "mot-de-passe-test" } })).json().token as string;
    const h = (tk: string) => ({ authorization: `Bearer ${tk}` });
    const louT = await login(lou);
    const pending = (await app.inject({ method: "GET", url: "/v1/reviews/pending", headers: h(louT) })).json().items;
    expect(pending).toHaveLength(1);
    const short = await app.inject({ method: "POST", url: "/v1/reviews", headers: h(louT), payload: { interactionId: pending[0].interactionId, subjectId: claire.id, body: "Bien" } });
    expect(short.statusCode).toBe(400);
    const ok = await app.inject({ method: "POST", url: "/v1/reviews", headers: h(louT), payload: { interactionId: pending[0].interactionId, subjectId: claire.id, body: "Très réactive, merci encore !" } });
    expect(ok.statusCode).toBe(201);
    const profile = (await app.inject({ method: "GET", url: "/v1/members/Claire_M", headers: h(louT) })).json();
    expect(profile.reviews).toEqual([]);
    const crcT = await login(crc);
    expect((await app.inject({ method: "GET", url: "/v1/admin/review-reports", headers: h(crcT) })).json().items).toEqual([]);
  });
});
