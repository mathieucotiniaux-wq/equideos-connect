/**
 * Se dépanner : produits interdits, DLC et échéance, limites et doublons, modération, réponses invisibles entre
 * membres, sélection (plusieurs sur une offre, une sur une demande), fermeture, compteurs, rappels, conversation.
 */
import { afterAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { CreateHelpBody } from "@equideos/shared";
import { buildApp } from "../src/app";
import { block, notification } from "../src/db/schema";
import { helpSweep } from "../src/jobs/help-sweep";
import { listHelpForCrc, moderateHelpAsCrc } from "../src/services/admin-help";
import * as cmd from "../src/services/help/commands";
import { listHelpConversations, listHelpMessages, postHelpMessage } from "../src/services/help/conversation";
import { getHelpView, helpMapItems, listHelpNearby, listMyHelps } from "../src/services/help/queries";
import { trustCounters } from "../src/services/relays/core";
import { addHelpPhoto, readHelpPhoto, removeHelpPhoto } from "../src/services/help/photos";
import sharp from "sharp";
import { makeMember, setupDb, T0, type Member } from "./helpers";

const { db } = setupDb();
const DAY = 86_400_000;
const at = (days: number) => new Date(T0.getTime() + days * DAY);
const c = (m: Member, now: Date = T0) => ({ db, actor: m.actor, now });
// T0 = lundi 4 janvier 2027, 10 h à Paris.

const offer = (over: Partial<CreateHelpBody> = {}): CreateHelpBody => ({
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
  ...over,
});
const request = (over: Partial<CreateHelpBody> = {}): CreateHelpBody => ({
  kind: "request",
  category: "forage",
  product: "Foin de prairie",
  quantity: 3,
  unit: "bale",
  urgent: false,
  postalCode: "22600",
  acceptWarning: true,
  ...over,
});

const events = async (accountId: string, event: string) =>
  (await db.select().from(notification).where(and(eq(notification.accountId, accountId), eq(notification.event, event)))).length;

async function people() {
  const lou = await makeMember(db, "Lou_22");
  const claire = await makeMember(db, "Claire_M");
  const hugo = await makeMember(db, "Hugo");
  const nina = await makeMember(db, "Nina");
  const crc = await makeMember(db, "CRC", "22600", { crc: true });
  return { lou, claire, hugo, nina, crc };
}

describe("publication", () => {
  it("bloque les produits interdits et envoie les mots à vérifier au service client", async () => {
    const { lou, crc } = await people();
    await expect(cmd.createHelp(c(lou), offer({ product: "Vermifuge pâte, 2 tubes" }))).rejects.toMatchObject({ code: "HELP_FORBIDDEN" });
    await expect(cmd.createHelp(c(lou), offer({ description: "Il reste aussi un antibiotique" }))).rejects.toMatchObject({ code: "HELP_FORBIDDEN" });
    const r = await cmd.createHelp(c(lou), offer({ product: "Complément articulaire", category: "supplement", description: "En traitement de fond" }));
    expect(r.status).toBe("open");
    expect(r.review).toEqual(["traitement"]);
    expect(await events(crc.id, "crc_help_review")).toBe(1);
    expect((await listHelpForCrc(db, "queue")).map((x) => x.id)).toEqual([r.id]);
  });

  it("vérifie la DLC et l'échéance : jamais après la DLC, 30 jours au plus", async () => {
    const { lou } = await people();
    await expect(cmd.createHelp(c(lou), offer({ dlc: "2027-01-04" }))).rejects.toMatchObject({ code: "DLC_PAST" });
    await expect(cmd.createHelp(c(lou), offer({ dlc: "2027-01-08", deadline: "2027-01-09" }))).rejects.toMatchObject({ code: "DEADLINE_AFTER_DLC" });
    await expect(cmd.createHelp(c(lou), request({ deadline: "2027-02-05" }))).rejects.toMatchObject({ code: "DEADLINE_TOO_FAR" });
    // Sans échéance choisie : 7 jours, ramenés à la veille de la DLC si elle tombe avant.
    const a = await cmd.createHelp(c(lou), offer({ dlc: "2027-01-08" }));
    expect((await getHelpView(db, lou.actor, a.id, T0)).deadlineDay).toBe("2027-01-07");
    const b = await cmd.createHelp(c(lou), request());
    expect((await getHelpView(db, lou.actor, b.id, T0)).deadlineDay).toBe("2027-01-11");
  });

  it("limite à 5 annonces ouvertes et refuse un doublon", async () => {
    const { lou } = await people();
    const first = await cmd.createHelp(c(lou), request());
    await expect(cmd.createHelp(c(lou), request({ product: "FOIN de prairie" }))).rejects.toMatchObject({ code: "HELP_DUPLICATE", details: { existingId: first.id } });
    await cmd.createHelp(c(lou), request({ product: "Paille", category: "bedding" }));
    await cmd.createHelp(c(lou), request({ product: "Copeaux", category: "bedding" }));
    await cmd.createHelp(c(lou), request({ product: "Enrubanné" }));
    await cmd.createHelp(c(lou), offer());
    await expect(cmd.createHelp(c(lou), request({ product: "Luzerne" }))).rejects.toMatchObject({ code: "HELP_LIMIT" });
  });

  it("une annonce « Autre » attend le service client avant d'être visible", async () => {
    const { lou, claire, crc, hugo } = await people();
    const r = await cmd.createHelp(c(lou), request({ category: "other", product: "Brosse de pansage", unit: "piece", quantity: 1, urgent: true }));
    expect(r.status).toBe("pending_review");
    await expect(getHelpView(db, claire.actor, r.id, T0)).rejects.toMatchObject({ status: 404 });
    expect((await getHelpView(db, lou.actor, r.id, T0)).underReview).toBe(true);
    await expect(moderateHelpAsCrc({ db, actor: hugo.actor, now: T0 }, r.id, "approve")).rejects.toMatchObject({ status: 403 });
    await moderateHelpAsCrc({ db, actor: crc.actor, now: T0 }, r.id, "approve");
    expect((await getHelpView(db, claire.actor, r.id, T0)).status).toBe("open");
    expect(await events(lou.id, "help_moderation")).toBe(1);
  });

  it("le service client refuse ou retire avec un motif", async () => {
    const { lou, claire, crc } = await people();
    const a = await cmd.createHelp(c(lou), request({ category: "other", product: "Licol taille cob", unit: "piece", quantity: 1 }));
    await expect(moderateHelpAsCrc({ db, actor: crc.actor, now: T0 }, a.id, "refuse")).rejects.toMatchObject({ code: "REASON_REQUIRED" });
    await moderateHelpAsCrc({ db, actor: crc.actor, now: T0 }, a.id, "refuse", "Petit matériel hors catégories");
    const va = await getHelpView(db, lou.actor, a.id, T0);
    expect([va.status, va.closeReason, va.closeNote]).toEqual(["closed", "removed", "Petit matériel hors catégories"]);
    const b = await cmd.createHelp(c(lou), offer());
    await cmd.respondHelp(c(claire), b.id, { message: "Je suis intéressée par 3 sacs." });
    await moderateHelpAsCrc({ db, actor: crc.actor, now: T0 }, b.id, "remove", "Annonce publicitaire");
    expect(await events(claire.id, "help_closed")).toBe(1);
    expect(await events(lou.id, "help_moderation")).toBe(2);
  });
});

describe("réponses et sélection", () => {
  it("les répondants ne se voient pas ; l'initiateur voit tout ; pas de réponse à sa propre annonce", async () => {
    const { lou, claire, hugo } = await people();
    const { id } = await cmd.createHelp(c(lou), offer());
    await expect(cmd.respondHelp(c(lou), id, { message: "Je réponds à moi-même ?" })).rejects.toMatchObject({ code: "NOT_ALLOWED_FOR_ROLE" });
    await cmd.respondHelp(c(claire), id, { message: "Je prendrais bien 4 sacs.", quantity: 4 });
    await cmd.respondHelp(c(hugo), id, { message: "Trois sacs pour moi si possible." });
    await expect(cmd.respondHelp(c(hugo), id, { message: "Encore une réponse !" })).rejects.toMatchObject({ code: "RESPONSE_STATE" });
    const vc = await getHelpView(db, claire.actor, id, T0);
    expect(vc.responses).toBeNull();
    expect(vc.me?.quantity).toBe(4);
    const vl = await getHelpView(db, lou.actor, id, T0);
    expect(vl.responses?.map((r) => r.pseudo)).toEqual(["Claire_M", "Hugo"]);
    expect(await events(lou.id, "help_response")).toBe(2);
    expect((await listMyHelps(db, lou.actor, T0))[0]?.responseCount).toBe(2);
    expect((await listMyHelps(db, claire.actor, T0))[0]?.responseCount).toBeNull();
  });

  it("une offre se partage entre plusieurs membres, une demande retient une réponse à la fois", async () => {
    const { lou, claire, hugo, nina } = await people();
    const o = await cmd.createHelp(c(lou), offer());
    const rc = (await cmd.respondHelp(c(claire), o.id, { message: "Quatre sacs pour moi." })).responseId;
    const rh = (await cmd.respondHelp(c(hugo), o.id, { message: "Trois sacs pour moi." })).responseId;
    await cmd.retainHelpResponse(c(lou), o.id, rc);
    await cmd.retainHelpResponse(c(lou), o.id, rh);
    const v = await getHelpView(db, lou.actor, o.id, T0);
    expect(v.exchangeInProgress).toBe(true);
    expect(v.status).toBe("open");
    expect((await listHelpNearby(db, nina.actor, {}, T0)).map((x) => x.id)).toContain(o.id);

    const d = await cmd.createHelp(c(nina), request());
    const r1 = (await cmd.respondHelp(c(claire), d.id, { message: "J'ai du foin en trop." })).responseId;
    const r2 = (await cmd.respondHelp(c(hugo), d.id, { message: "Moi aussi, à 5 km." })).responseId;
    await cmd.retainHelpResponse(c(nina), d.id, r1);
    await expect(cmd.retainHelpResponse(c(nina), d.id, r2)).rejects.toMatchObject({ code: "ONE_RETAINED" });
    await cmd.unretainHelpResponse(c(nina), d.id, r1);
    await cmd.retainHelpResponse(c(nina), d.id, r2);
    expect(await events(claire.id, "help_retained")).toBe(3); // offre, demande, levée
  });

  it("« C'est réglé » : résolue avec réponse retenue, compteurs pour les deux ; sinon résolue hors application", async () => {
    const { lou, claire, hugo } = await people();
    const { id } = await cmd.createHelp(c(lou), offer());
    const rc = (await cmd.respondHelp(c(claire), id, { message: "Quatre sacs pour moi." })).responseId;
    await cmd.respondHelp(c(hugo), id, { message: "Trois sacs pour moi." });
    await cmd.retainHelpResponse(c(lou), id, rc);
    await cmd.resolveHelp(c(lou, at(1)), id);
    const v = await getHelpView(db, lou.actor, id, at(1));
    expect([v.status, v.closeReason]).toEqual(["closed", "resolved"]);
    expect(v.responses?.map((r) => r.status)).toEqual(["retained", "not_retained"]);
    expect(v.allowedActions).toEqual(["republish"]);
    expect(await events(hugo.id, "help_closed")).toBe(1);
    const counters = await trustCounters(db, [lou.id, claire.id, hugo.id], at(1));
    expect([counters.get(lou.id)!.helpsResolved, counters.get(claire.id)!.helpsResolved, counters.get(hugo.id)!.helpsResolved]).toEqual([1, 1, 0]);
    // Fermée : hors de la carte, toujours visible des répondants.
    expect((await helpMapItems(db, hugo.actor, [-4, 47, -1, 49], at(1))).length).toBe(0);
    expect((await getHelpView(db, hugo.actor, id, at(1))).me?.status).toBe("not_retained");

    const other = await cmd.createHelp(c(lou), request());
    await cmd.resolveHelp(c(lou), other.id);
    expect((await getHelpView(db, lou.actor, other.id, T0)).closeReason).toBe("resolved_outside");
  });

  it("annulation avec motif : les répondants sont prévenus", async () => {
    const { lou, claire } = await people();
    const { id } = await cmd.createHelp(c(lou), offer());
    await cmd.respondHelp(c(claire), id, { message: "Quatre sacs pour moi." });
    await cmd.cancelHelp(c(lou), id, "unavailable");
    const v = await getHelpView(db, lou.actor, id, T0);
    expect([v.closeReason, v.closeNote]).toEqual(["cancelled", "Article plus disponible"]);
    expect(await events(claire.id, "help_closed")).toBe(1);
    await expect(cmd.respondHelp(c(claire), id, { message: "Encore là ?" })).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
});

describe("échéances", () => {
  it("prolongation unique, puis rappel la veille et expiration", async () => {
    const { lou } = await people();
    const { id } = await cmd.createHelp(c(lou), request()); // échéance le 11/01
    await expect(cmd.extendHelp(c(lou), id, "2027-02-05")).rejects.toMatchObject({ code: "DEADLINE_TOO_FAR" });
    await cmd.extendHelp(c(lou), id, "2027-01-14");
    await expect(cmd.extendHelp(c(lou), id, "2027-01-20")).rejects.toMatchObject({ code: "ALREADY_EXTENDED" });
    await helpSweep(db, new Date("2027-01-13T23:30:00Z"));
    await helpSweep(db, new Date("2027-01-14T08:00:00Z"));
    expect(await events(lou.id, "help_reminders")).toBe(1);
    const r = await helpSweep(db, new Date("2027-01-14T23:00:01Z"));
    expect(r.expired).toBe(1);
    expect((await getHelpView(db, lou.actor, id, at(11))).closeReason).toBe("expired");
    expect(await events(lou.id, "help_expired")).toBe(1);
  });

  it("une offre expire au plus tard le jour de sa DLC ; « C'est réglé ? » 3 jours après une sélection", async () => {
    const { lou, claire } = await people();
    const { id } = await cmd.createHelp(c(lou), offer({ dlc: "2027-01-08", deadline: "2027-01-07" }));
    const rc = (await cmd.respondHelp(c(claire), id, { message: "Quatre sacs pour moi." })).responseId;
    await cmd.retainHelpResponse(c(lou), id, rc);
    await helpSweep(db, at(2));
    expect(await events(lou.id, "help_reminders")).toBe(0);
    await helpSweep(db, at(3));
    expect(await events(lou.id, "help_reminders")).toBe(2); // « réglé ? » et veille de l'échéance
    await helpSweep(db, new Date("2027-01-07T23:00:01Z"));
    expect((await getHelpView(db, lou.actor, id, at(4))).closeReason).toBe("expired");
  });
});

describe("conversation privée", () => {
  it("à deux seulement ; après la fermeture, seule la réponse retenue peut encore écrire 30 jours", async () => {
    const { lou, claire, hugo } = await people();
    const { id } = await cmd.createHelp(c(lou), offer());
    const rc = (await cmd.respondHelp(c(claire), id, { message: "Quatre sacs pour moi." })).responseId;
    const rh = (await cmd.respondHelp(c(hugo), id, { message: "Trois sacs pour moi." })).responseId;
    await postHelpMessage(c(claire), id, rc, "Je peux passer samedi matin.");
    await expect(listHelpMessages(db, hugo.actor, id, rc, {}, T0)).rejects.toMatchObject({ status: 404 });
    await cmd.retainHelpResponse(c(lou), id, rc);
    const msgs = await listHelpMessages(db, lou.actor, id, rc, {}, T0);
    expect(msgs.items.map((m) => m.kind)).toEqual(["text", "system"]);
    expect(await events(lou.id, "help_message")).toBe(1);
    await cmd.resolveHelp(c(lou), id);
    await postHelpMessage(c(claire, at(10)), id, rc, "Merci encore pour les sacs !");
    await expect(postHelpMessage(c(hugo, at(1)), id, rh, "Et moi ?")).rejects.toMatchObject({ code: "CONVERSATION_CLOSED" });
    await expect(postHelpMessage(c(claire, at(31)), id, rc, "Trop tard")).rejects.toMatchObject({ code: "CONVERSATION_CLOSED" });
    const convs = await listHelpConversations(db, lou.actor, at(1));
    expect(convs.map((x) => x.otherPseudo)).toEqual(["Claire_M"]);
  });

  it("un membre bloqué ne voit pas l'annonce", async () => {
    const { lou, claire } = await people();
    const { id } = await cmd.createHelp(c(lou), offer());
    await db.insert(block).values({ blockerId: lou.id, blockedId: claire.id });
    await expect(getHelpView(db, claire.actor, id, T0)).rejects.toMatchObject({ status: 404 });
    expect((await listHelpNearby(db, claire.actor, {}, T0)).length).toBe(0);
  });
});

describe("photos", () => {
  /** JPEG de test avec des métadonnées EXIF (appareil, position) qui doivent disparaître. */
  const jpeg = () =>
    sharp({ create: { width: 2400, height: 1600, channels: 3, background: "#C8A060" } })
      .withExif({ IFD0: { Make: "Téléphone", Model: "Test" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "48/1 10/1 0/1" } })
      .jpeg()
      .toBuffer();
  const parse = (url: string) => {
    const u = new URL(url, "http://x");
    return [u.pathname.split("/").at(-1)!, Number(u.searchParams.get("e")), u.searchParams.get("s")!] as const;
  };

  it("3 au plus, offres seulement, réencodées sans métadonnées, effacées à la fermeture", async () => {
    const { lou, claire } = await people();
    const { id } = await cmd.createHelp(c(lou), offer());
    const r = await cmd.createHelp(c(lou), request());
    await expect(addHelpPhoto(c(lou), r.id, await jpeg())).rejects.toMatchObject({ code: "PHOTO_OFFER_ONLY" });
    await expect(addHelpPhoto(c(claire), id, await jpeg())).rejects.toMatchObject({ status: 404 });
    await expect(addHelpPhoto(c(lou), id, Buffer.from("pas une image"))).rejects.toMatchObject({ code: "PHOTO_INVALID" });
    const first = await addHelpPhoto(c(lou), id, await jpeg());
    await addHelpPhoto(c(lou), id, await jpeg());
    await addHelpPhoto(c(lou), id, await jpeg());
    await expect(addHelpPhoto(c(lou), id, await jpeg())).rejects.toMatchObject({ code: "PHOTO_LIMIT" });
    await removeHelpPhoto(c(lou), id, first.photoId);
    await addHelpPhoto(c(lou), id, await jpeg());

    const v = await getHelpView(db, claire.actor, id, new Date());
    expect(v.photos).toHaveLength(3);
    const [pid, e, sig] = parse(v.photos[0]!.url);
    const img = await readHelpPhoto(db, pid, e, sig);
    const meta = await sharp(img).metadata();
    expect([meta.format, meta.width, meta.exif]).toEqual(["webp", 1600, undefined]);
    await expect(readHelpPhoto(db, pid, e, "faux")).rejects.toMatchObject({ status: 404 });
    expect((await listHelpNearby(db, claire.actor, {}, new Date()))[0]?.photo).not.toBeNull();

    await cmd.cancelHelp(c(lou), id, "unavailable");
    await expect(readHelpPhoto(db, pid, e, sig)).rejects.toMatchObject({ status: 404 });
    expect((await getHelpView(db, lou.actor, id, new Date())).photos).toEqual([]);
    const left = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM help_photo WHERE interaction_id = ${id} AND data IS NOT NULL`);
    expect(Number(left[0]!.n)).toBe(0);
  });
});

describe("API", () => {
  let app: FastifyInstance | undefined;
  afterAll(async () => app?.close());

  it("publie, répond et affiche sur la carte avec les autres services", async () => {
    app ??= await buildApp({ db, logger: false, rateLimit: false });
    const { lou, claire } = await people();
    const login = async (m: Member) =>
      (await app!.inject({ method: "POST", url: "/v1/auth/login", payload: { email: m.email, password: "mot-de-passe-test" } })).json().token as string;
    const h = (t: string) => ({ authorization: `Bearer ${t}` });
    const [tl, tc] = [await login(lou), await login(claire)];
    const { dlc: _dlc, ...noDlc } = offer();
    expect((await app.inject({ method: "POST", url: "/v1/help", headers: h(tl), payload: noDlc })).statusCode).toBe(400);
    const created = await app.inject({ method: "POST", url: "/v1/help", headers: h(tl), payload: { ...offer(), dlc: "2099-01-01" } });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    const res = await app.inject({ method: "POST", url: `/v1/help/${id}/responses`, headers: h(tc), payload: { message: "Je prendrais bien 2 sacs." } });
    expect(res.statusCode).toBe(201);
    expect(res.json().me.status).toBe("sent");
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#336699" } }).png().toBuffer();
    const up = await app.inject({ method: "POST", url: `/v1/help/${id}/photos`, headers: { ...h(tl), "content-type": "image/png" }, payload: png });
    expect(up.statusCode).toBe(201);
    const photoUrl = up.json().photos[0].url as string;
    const got = await app.inject({ method: "GET", url: photoUrl });
    expect([got.statusCode, got.headers["content-type"]]).toEqual([200, "image/webp"]);
    const map = await app.inject({ method: "GET", url: "/v1/map?bbox=-3.5,47.8,-2.1,48.6", headers: h(tc) });
    expect(map.json().groups.flatMap((g: { items: { service: string }[] }) => g.items).some((x: { service: string }) => x.service === "help")).toBe(true);
    const prefs = await app.inject({ method: "GET", url: "/v1/me/notification-preferences?service=help", headers: h(tc) });
    expect(prefs.json().items.find((x: { event: string }) => x.event === "help_moderation").locked).toBe(true);
  });
});
