/**
 * Adopt my foal : vente interdite, limites de date, alertes à 200 km (éleveurs, même hors plafond), mise en relation
 * (une proposition à la fois, acceptation sous 12 h), état final « En relation », expiration et prolongation,
 * retrait par le service client, conversation privée.
 */
import { afterAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import type { CreateFoalBody } from "@equideos/shared";
import { buildApp } from "../src/app";
import { notification } from "../src/db/schema";
import { foalSweep } from "../src/jobs/foal-sweep";
import * as cmd from "../src/services/foal/commands";
import { listFoalConversations, listFoalMessages, postFoalMessage } from "../src/services/foal/conversation";
import { foalMapItems, getFoalView, listFoalForCrc, listFoalNearby, listMyFoals } from "../src/services/foal/queries";
import { savePreferences } from "../src/services/notify";
import { readPhoto } from "../src/services/photos";
import { makeMember, setupDb, T0, type Member } from "./helpers";

const { db } = setupDb();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const atH = (hours: number) => new Date(T0.getTime() + hours * HOUR);
const c = (m: Member, now: Date = T0) => ({ db, actor: m.actor, now });
// T0 = lundi 4 janvier 2027, 10 h à Paris.

const orphan = (over: Partial<Extract<CreateFoalBody, { kind: "orphan" }>> = {}): CreateFoalBody => ({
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
  ...over,
});
const mare = (over: Partial<Extract<CreateFoalBody, { kind: "mare" }>> = {}): CreateFoalBody => ({
  kind: "mare",
  eventDate: "2026-12-30",
  lactating: true,
  mareAge: 9,
  nursedBefore: "unknown",
  vaccinated: true,
  dewormed: true,
  size: "large",
  travel: "both",
  maxDistanceKm: 100,
  description: "Jument de 9 ans, poulain mort-né il y a 5 jours, encore beaucoup de lait. Calme et facile.",
  postalCode: "22600",
  acceptWarning: true,
  ...over,
});

const events = async (accountId: string, event: string) =>
  (await db.select().from(notification).where(and(eq(notification.accountId, accountId), eq(notification.event, event)))).length;
const breeder = async (m: Member) => db.execute(sql`UPDATE profile SET activities = '{breeding}' WHERE account_id = ${m.id}`);

async function people() {
  const lou = await makeMember(db, "Lou_22");
  const claire = await makeMember(db, "Claire_M");
  const hugo = await makeMember(db, "Hugo");
  const nina = await makeMember(db, "Nina", "35000");
  const crc = await makeMember(db, "CRC", "22600", { crc: true });
  return { lou, claire, hugo, nina, crc };
}

describe("publication", () => {
  it("refuse la vente et les dates hors limites ; 2 annonces publiées par sens", async () => {
    const { lou } = await people();
    await expect(cmd.createFoal(c(lou), orphan({ description: "Pouliche à vendre, née samedi, bon modèle pour le sport." }))).rejects.toMatchObject({ code: "FOAL_FORBIDDEN" });
    await expect(cmd.createFoal(c(lou), mare({ description: "Jument en lait disponible, prix à discuter selon la durée." }))).rejects.toMatchObject({ code: "FOAL_FORBIDDEN" });
    await expect(cmd.createFoal(c(lou), orphan({ eventDate: "2026-12-04" }))).rejects.toMatchObject({ code: "FOAL_TOO_OLD" });
    await expect(cmd.createFoal(c(lou), mare({ eventDate: "2026-12-13" }))).rejects.toMatchObject({ code: "MARE_TOO_LATE" });
    await expect(cmd.createFoal(c(lou), orphan({ eventDate: "2027-01-05" }))).rejects.toMatchObject({ code: "DATE_FUTURE" });
    await cmd.createFoal(c(lou), orphan());
    await cmd.createFoal(c(lou), orphan());
    await expect(cmd.createFoal(c(lou), orphan())).rejects.toMatchObject({ code: "FOAL_LIMIT" });
    // Tout membre peut publier dans les deux sens, éleveur ou non.
    await expect(cmd.createFoal(c(lou), mare())).resolves.toMatchObject({ id: expect.any(String) });
  });

  it("échéances : orphelin 72 h prolongeable jusqu'à ses 30 jours, poulinière 21 jours après la perte", async () => {
    const { lou } = await people();
    const o = await cmd.createFoal(c(lou), orphan());
    expect((await getFoalView(db, lou.actor, o.id, T0)).deadlineAt).toBe(atH(72).toISOString());
    await cmd.extendFoal(c(lou, atH(60)), o.id);
    expect((await getFoalView(db, lou.actor, o.id, atH(60))).deadlineAt).toBe(atH(132).toISOString());
    const m = await cmd.createFoal(c(lou), mare());
    const vm = await getFoalView(db, lou.actor, m.id, T0);
    expect(vm.deadlineAt).toBe("2027-01-20T22:59:59.999Z");
    expect(vm.allowedActions).not.toContain("extend");
    // Un poulain né il y a 29 jours : 72 h ramenées à ses 30 jours, plus de prolongation possible.
    const old = await cmd.createFoal(c(lou), orphan({ eventDate: "2026-12-06" }));
    const vo = await getFoalView(db, lou.actor, old.id, T0);
    expect(vo.deadlineAt).toBe("2027-01-05T22:59:59.999Z");
    await expect(cmd.extendFoal(c(lou, atH(10)), old.id)).rejects.toMatchObject({ code: "CANNOT_EXTEND" });
  });
});

describe("alertes", () => {
  it("orphelin : éleveurs à 200 km, même au-delà du plafond, sauf s'ils ont coupé l'alerte ; auteurs d'une poulinière", async () => {
    const { lou, claire, hugo, nina } = await people();
    const far = await makeMember(db, "Loin", "38000");
    const quiet = await makeMember(db, "Discret");
    const curious = await makeMember(db, "Curieux", "35000");
    for (const m of [claire, nina, far, quiet]) await breeder(m);
    await db.transaction((tx) => savePreferences(tx, quiet.id, [{ event: "foal_orphan_nearby", push: false, email: false }], "adopt_my_foal"));
    // Non éleveur qui active l'alerte avec un rayon de 20 km : Rennes est trop loin.
    await db.transaction((tx) => savePreferences(tx, curious.id, [{ event: "foal_orphan_nearby", push: true, email: false, radiusKm: 20 }], "adopt_my_foal"));
    // Claire a déjà reçu 3 alertes urgentes aujourd'hui : l'orphelin passe quand même.
    for (let i = 0; i < 3; i++)
      await db.insert(notification).values({ accountId: claire.id, event: "help_urgent_nearby", payload: {}, pushStatus: "skipped", emailStatus: "none", createdAt: T0 });
    await cmd.createFoal(c(hugo), mare()); // Hugo n'est pas éleveur mais propose une jument.
    const o = await cmd.createFoal(c(lou), orphan());
    expect(o.alerted).toBe(3);
    for (const [m, n] of [[claire, 1], [nina, 1], [hugo, 1], [far, 0], [quiet, 0], [curious, 0], [lou, 0]] as const) expect(await events(m.id, "foal_orphan_nearby")).toBe(n);
    const [n] = await db.select().from(notification).where(and(eq(notification.accountId, claire.id), eq(notification.event, "foal_orphan_nearby")));
    expect([n!.pushStatus, n!.emailStatus]).toEqual(["pending", "pending"]);
  });

  it("poulinière : les auteurs d'un orphelin publié à 200 km sont prévenus", async () => {
    const { lou, claire, nina } = await people();
    const far = await makeMember(db, "Loin", "38000");
    await cmd.createFoal(c(lou), orphan());
    await cmd.createFoal(c(far), orphan({ postalCode: "38000" }));
    await cmd.createFoal(c(nina), mare());
    expect(await events(lou.id, "foal_mare_nearby")).toBe(1);
    expect(await events(far.id, "foal_mare_nearby")).toBe(0);
    expect(await events(claire.id, "foal_mare_nearby")).toBe(0);
  });
});

describe("mise en relation", () => {
  it("une proposition à la fois ; l'acceptation clôt l'annonce « En relation » et prévient les autres", async () => {
    const { lou, claire, hugo, nina } = await people();
    const { id } = await cmd.createFoal(c(lou), orphan());
    await expect(cmd.respondFoal(c(lou), id, "Je réponds à ma propre annonce")).rejects.toMatchObject({ code: "NOT_ALLOWED_FOR_ROLE" });
    await expect(cmd.respondFoal(c(claire), id, "Ma jument est à vendre si besoin")).rejects.toMatchObject({ code: "FOAL_FORBIDDEN" });
    const a = await cmd.respondFoal(c(claire, atH(1)), id, "Ma jument a perdu son poulain hier, elle a du lait.");
    const b = await cmd.respondFoal(c(hugo, atH(2)), id, "J'ai une ponette nourrice à 20 km, déjà adoptante.");
    const vc = await getFoalView(db, claire.actor, id, atH(2));
    expect([vc.responses, vc.me?.status]).toEqual([null, "sent"]);
    expect((await getFoalView(db, lou.actor, id, atH(2))).responses).toHaveLength(2);

    await cmd.proposeFoal(c(lou, atH(3)), id, a.responseId);
    await expect(cmd.proposeFoal(c(lou, atH(3)), id, b.responseId)).rejects.toMatchObject({ code: "PROPOSAL_PENDING" });
    expect(await events(claire.id, "foal_proposal")).toBe(1);
    const vp = await getFoalView(db, claire.actor, id, atH(3));
    expect(vp.allowedActions).toEqual(expect.arrayContaining(["accept_proposal", "decline_proposal"]));
    expect(vp.me?.proposalDeadline).toBe(atH(15).toISOString());
    await expect(cmd.acceptFoalProposal(c(hugo, atH(4)), id)).rejects.toMatchObject({ code: "RESPONSE_STATE" });

    await cmd.acceptFoalProposal(c(claire, atH(4)), id);
    const v = await getFoalView(db, lou.actor, id, atH(4));
    expect(v.status).toBe("matched");
    expect(v.responses!.map((r) => r.status)).toEqual(["matched", "not_retained"]);
    expect(v.allowedActions).toEqual([]);
    expect(await events(lou.id, "foal_proposal_answer")).toBe(1);
    expect(await events(hugo.id, "foal_closed")).toBe(1);
    expect(await foalMapItems(db, nina.actor, [-4, 47, -1, 49], atH(4))).toHaveLength(0);
    // La conversation des deux propriétaires reste ouverte, celle de Hugo passe en lecture seule.
    await postFoalMessage(c(claire, atH(30 * 24)), id, a.responseId, "Je peux venir chercher la pouliche samedi.");
    await expect(postFoalMessage(c(hugo, atH(5)), id, b.responseId, "Encore disponible ?")).rejects.toMatchObject({ code: "CONVERSATION_CLOSED" });
    expect((await listFoalMessages(db, lou.actor, id, a.responseId)).canWrite).toBe(true);
    expect((await listMyFoals(db, claire.actor, atH(5)))[0]).toMatchObject({ status: "matched", me: { response: "matched" } });
  });

  it("déclinée ou sans réponse sous 12 h : l'initiateur peut proposer une autre réponse", async () => {
    const { lou, claire, hugo } = await people();
    const { id } = await cmd.createFoal(c(lou), mare());
    const a = await cmd.respondFoal(c(claire), id, "Mon poulain orphelin a 3 jours, à 15 km.");
    const b = await cmd.respondFoal(c(hugo), id, "Poulain orphelin de 10 jours, je peux me déplacer.");
    await cmd.proposeFoal(c(lou, atH(1)), id, a.responseId);
    await cmd.declineFoalProposal(c(claire, atH(2)), id);
    expect((await getFoalView(db, claire.actor, id, atH(2))).me?.status).toBe("declined");
    await cmd.proposeFoal(c(lou, atH(3)), id, b.responseId);
    expect((await foalSweep(db, atH(9))).reminders).toBe(1); // relance à 6 h
    expect((await foalSweep(db, atH(10))).reminders).toBe(0);
    const r = await foalSweep(db, atH(15));
    expect(r.proposalsLapsed).toBe(1);
    expect((await getFoalView(db, hugo.actor, id, atH(15))).me?.status).toBe("sent");
    expect(await events(lou.id, "foal_proposal_answer")).toBe(2);
    // L'initiateur peut aussi retirer sa proposition.
    await cmd.proposeFoal(c(lou, atH(16)), id, b.responseId);
    await cmd.cancelFoalProposal(c(lou, atH(17)), id);
    expect((await getFoalView(db, lou.actor, id, atH(17))).allowedActions).toContain("propose");
  });
});

describe("fin d'annonce", () => {
  it("expire à l'échéance (rappel 12 h avant pour l'orphelin), annulation avec motif, retrait par le service client", async () => {
    const { lou, claire, crc } = await people();
    const o = await cmd.createFoal(c(lou), orphan());
    await cmd.respondFoal(c(claire), o.id, "Jument disponible à côté de Loudéac.");
    expect((await foalSweep(db, atH(61))).reminders).toBe(1);
    expect((await foalSweep(db, atH(72))).expired).toBe(1);
    expect((await getFoalView(db, lou.actor, o.id, atH(72))).allowedActions).toEqual(["republish"]);
    expect(await events(lou.id, "foal_expired")).toBe(1);
    expect(await events(claire.id, "foal_closed")).toBe(1);

    const m = await cmd.createFoal(c(lou, atH(73)), mare());
    await cmd.cancelFoal(c(lou, atH(74)), m.id, "mare_dry");
    expect((await getFoalView(db, lou.actor, m.id, atH(74))).closeNote).toBe("Jument tarie");

    const x = await cmd.createFoal(c(lou, atH(75)), mare());
    expect((await listFoalForCrc(db, "open", atH(75))).map((r) => r.id)).toEqual([x.id]);
    await cmd.removeFoal({ db, actor: crc.actor, now: atH(76) }, x.id, "Annonce de vente déguisée");
    expect((await getFoalView(db, lou.actor, x.id, atH(76))).status).toBe("removed");
    await savePreferencesOff(lou);
    expect(await events(lou.id, "foal_moderation")).toBe(1);
  });

  it("photos : 3 au plus sur les deux sens, effacées dès la clôture", async () => {
    const { lou } = await people();
    const { id } = await cmd.createFoal(c(lou), mare());
    const jpg = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#2CA9A1" } }).jpeg().withExif({ IFD0: { Artist: "Lou" } }).toBuffer();
    for (let i = 0; i < 3; i++) await cmd.addFoalPhoto(c(lou), id, jpg);
    await expect(cmd.addFoalPhoto(c(lou), id, jpg)).rejects.toMatchObject({ code: "PHOTO_LIMIT" });
    const [p] = (await getFoalView(db, lou.actor, id, T0)).photos;
    const u = new URL(p!.url, "http://x");
    const data = await readPhoto(db, p!.id, Number(u.searchParams.get("e")), u.searchParams.get("s")!);
    expect((await sharp(data).metadata()).exif).toBeUndefined();
    await cmd.cancelFoal(c(lou, atH(1)), id, "found_elsewhere");
    await expect(readPhoto(db, p!.id, Number(u.searchParams.get("e")), u.searchParams.get("s")!)).rejects.toMatchObject({ status: 404 });
    const [{ n }] = (await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM help_photo WHERE interaction_id = ${id} AND data IS NOT NULL`)) as unknown as [{ n: number }];
    expect(n).toBe(0);
  });

  it("un membre bloqué ne voit pas l'annonce ; la liste suit le rayon de l'alerte", async () => {
    const { lou, claire, nina } = await people();
    const { id } = await cmd.createFoal(c(lou), orphan());
    expect((await listFoalNearby(db, nina.actor, {}, T0)).map((x) => x.id)).toEqual([id]);
    await db.transaction((tx) => savePreferences(tx, nina.id, [{ event: "foal_orphan_nearby", push: true, email: true, radiusKm: 20 }], "adopt_my_foal"));
    expect(await listFoalNearby(db, nina.actor, {}, T0)).toHaveLength(0);
    await db.execute(sql`INSERT INTO block (blocker_id, blocked_id) VALUES (${lou.id}, ${claire.id})`);
    await expect(getFoalView(db, claire.actor, id, T0)).rejects.toMatchObject({ status: 404 });
    expect(await listFoalConversations(db, claire.actor)).toEqual([]);
  });
});

/** Le retrait est une notification verrouillée : elle part même si le membre a tout coupé. */
async function savePreferencesOff(m: Member) {
  await db.transaction((tx) => savePreferences(tx, m.id, [{ event: "foal_moderation", push: false, email: false }], "adopt_my_foal"));
}

describe("API", () => {
  let app: FastifyInstance | undefined;
  afterAll(async () => app?.close());

  it("publie, répond, ajoute une photo, affiche sur la carte ; réglage du rayon", async () => {
    app ??= await buildApp({ db, logger: false, rateLimit: false });
    const { lou, claire } = await people();
    const login = async (m: Member) =>
      (await app!.inject({ method: "POST", url: "/v1/auth/login", payload: { email: m.email, password: "mot-de-passe-test" } })).json().token as string;
    const h = (t: string) => ({ authorization: `Bearer ${t}` });
    const [tl, tc] = [await login(lou), await login(claire)];
    const today = new Date().toISOString().slice(0, 10);
    const { lactating: _l, ...noMilk } = mare({ eventDate: today }) as Extract<CreateFoalBody, { kind: "mare" }>;
    expect((await app.inject({ method: "POST", url: "/v1/foals", headers: h(tl), payload: noMilk })).statusCode).toBe(400);
    const created = await app.inject({ method: "POST", url: "/v1/foals", headers: h(tl), payload: orphan({ eventDate: today }) });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    const res = await app.inject({ method: "POST", url: `/v1/foals/${id}/responses`, headers: h(tc), payload: { message: "Ma jument peut l'adopter, à 10 km." } });
    expect([res.statusCode, res.json().me.status]).toEqual([201, "sent"]);
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#1E7F79" } }).png().toBuffer();
    const up = await app.inject({ method: "POST", url: `/v1/foals/${id}/photos`, headers: { ...h(tl), "content-type": "image/png" }, payload: png });
    expect(up.statusCode).toBe(201);
    const got = await app.inject({ method: "GET", url: up.json().photos[0].url as string });
    expect([got.statusCode, got.headers["content-type"]]).toEqual([200, "image/webp"]);
    const map = await app.inject({ method: "GET", url: "/v1/map?bbox=-3.5,47.8,-2.1,48.6", headers: h(tc) });
    expect(map.json().groups.flatMap((g: { items: { service: string }[] }) => g.items).some((x: { service: string }) => x.service === "adopt_my_foal")).toBe(true);
    const put = await app.inject({
      method: "PUT",
      url: "/v1/me/notification-preferences?service=adopt_my_foal",
      headers: h(tc),
      payload: { items: [{ event: "foal_orphan_nearby", push: true, email: false, radiusKm: 80 }] },
    });
    expect(put.json().items.find((x: { event: string }) => x.event === "foal_orphan_nearby")).toMatchObject({ radiusKm: 80, email: false });
    const prof = await app.inject({ method: "PATCH", url: "/v1/me/profile", headers: h(tc), payload: { activities: ["breeding", "leisure"] } });
    expect(prof.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: h(tc) })).json().activities).toEqual(["breeding", "leisure"]);
  });
});
