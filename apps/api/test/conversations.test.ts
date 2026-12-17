/**
 * Conversation de groupe : réservée aux participants, notifications groupées, blocage, lecture seule après clôture,
 * signalement et masquage, et droits de la base (aucun message réécrit ni effacé).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { block, conversationMessage, notification } from "../src/db/schema";
import * as cmd from "../src/services/group-orders/commands";
import { getOrderView } from "../src/services/group-orders/queries";
import { hideMessage, listConversations, listMessages, markRead, postMessage, reportMessage } from "../src/services/conversations";
import { makeMember, setupDb, T0, type Member } from "./helpers";

const { db, ownerDb } = setupDb();
const c = (m: Member, now: Date = T0) => ({ db, actor: m.actor, now });
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

async function scenario() {
  const lou = await makeMember(db, "Lou_22");
  const claire = await makeMember(db, "Claire_M");
  const hugo = await makeMember(db, "Hugo");
  const voisin = await makeMember(db, "Voisin");
  const { id } = await cmd.createDraft(c(lou), { postalCode: "22600", deadline: "2027-01-30", estimateCents: 12_000 });
  await cmd.publish(c(lou), id);
  await cmd.join(c(claire), id, 7_000);
  await cmd.join(c(hugo), id, 5_000);
  return { lou, claire, hugo, voisin, id };
}

const notes = (accountId: string, event = "new_message") =>
  db.select().from(notification).where(and(eq(notification.accountId, accountId), eq(notification.event, event)));

describe("accès à la conversation", () => {
  it("initiateur et participants lisent et écrivent ; le système annonce les arrivées", async () => {
    const { lou, claire, id } = await scenario();
    await postMessage(c(claire, minutes(1)), id, "Je peux récupérer chez Lou samedi.");
    await postMessage(c(lou, minutes(2)), id, "Parfait, à partir de 10 h.");
    const page = await listMessages(db, lou.actor, id, {}, minutes(3));
    expect(page.canWrite).toBe(true);
    const texts = page.items.map((m) => [m.kind, m.author?.pseudo ?? null, m.body]);
    expect(texts).toEqual([
      ["system", null, "Claire_M a rejoint la commande."],
      ["system", null, "Hugo a rejoint la commande."],
      ["text", "Claire_M", "Je peux récupérer chez Lou samedi."],
      ["text", "Lou_22", "Parfait, à partir de 10 h."],
    ]);
    expect(page.items[3]!.author).toMatchObject({ isMe: true, roles: ["initiator", "receiver"] });
  });

  it("un membre qui voit la commande sans y participer reçoit 403 ; une commande invisible reste 404", async () => {
    const { lou, voisin, id } = await scenario();
    await expect(listMessages(db, voisin.actor, id, {}, minutes(1))).rejects.toMatchObject({ status: 403, code: "CONVERSATION_MEMBERS_ONLY" });
    await expect(postMessage(c(voisin, minutes(1)), id, "Bonjour")).rejects.toMatchObject({ status: 403 });
    const { id: draft } = await cmd.createDraft(c(lou), { postalCode: "22600", deadline: "2027-01-30", estimateCents: 9_000 });
    await expect(listMessages(db, voisin.actor, draft, {}, minutes(1))).rejects.toMatchObject({ status: 404 });
  });

  it("un participant qui se retire perd l'accès, historique compris", async () => {
    const { claire, hugo, id } = await scenario();
    await postMessage(c(claire, minutes(1)), id, "Message d'avant le départ");
    await cmd.withdraw(c(hugo, minutes(2)), id);
    await expect(listMessages(db, hugo.actor, id, {}, minutes(3))).rejects.toMatchObject({ status: 403 });
    const page = await listMessages(db, claire.actor, id, {}, minutes(3));
    expect(page.items.at(-1)).toMatchObject({ kind: "system", body: "Hugo a quitté la commande." });
  });

  it("après annulation, ceux qui participaient lisent encore mais n'écrivent plus", async () => {
    const { lou, claire, id } = await scenario();
    await cmd.cancelOrder(c(lou, minutes(5)), id, "Plus de place pour stocker");
    const page = await listMessages(db, claire.actor, id, {}, minutes(6));
    expect(page.canWrite).toBe(false);
    expect(page.items.at(-1)!.body).toBe("La commande groupée a été annulée par l'initiateur.");
    await expect(postMessage(c(claire, minutes(6)), id, "Dommage")).rejects.toMatchObject({ status: 409, code: "CONVERSATION_CLOSED" });
    expect((await listConversations(db, claire.actor)).map((x) => x.orderId)).toContain(id);
  });
});

describe("notifications et lecture", () => {
  it("une seule notification par fenêtre de 15 minutes, jamais à l'auteur, sans le texte du message", async () => {
    const { lou, claire, hugo, id } = await scenario();
    await postMessage(c(claire, minutes(1)), id, "Premier");
    await postMessage(c(claire, minutes(3)), id, "Deuxième");
    await postMessage(c(claire, minutes(20)), id, "Plus tard");
    expect(await notes(lou.id)).toHaveLength(2);
    expect(await notes(hugo.id)).toHaveLength(2);
    expect(await notes(claire.id)).toHaveLength(0);
    for (const n of await notes(lou.id)) expect(JSON.stringify(n.payload)).not.toContain("Premier");
  });

  it("compte les non lus, dans la fiche et la liste, et les remet à zéro", async () => {
    const { lou, claire, id } = await scenario();
    await postMessage(c(claire, minutes(1)), id, "Un");
    await postMessage(c(claire, minutes(2)), id, "Deux");
    // Seuls les messages des membres comptent, pas ceux du système (arrivées).
    expect((await getOrderView(db, lou.actor, id, minutes(3))).conversation).toEqual({ unread: 2, canWrite: true });
    const [conv] = await listConversations(db, lou.actor);
    expect(conv).toMatchObject({ orderId: id, unread: 2, lastMessage: { preview: "Deux", system: false } });
    const page = await listMessages(db, lou.actor, id, {}, minutes(3));
    await markRead(db, lou.actor, id, page.items.at(-1)!.seq, minutes(3));
    expect((await getOrderView(db, lou.actor, id, minutes(3))).conversation).toEqual({ unread: 0, canWrite: true });
    // Écrire vaut lecture de tout ce qui précède : l'auteur n'a rien en non lu.
    expect((await getOrderView(db, claire.actor, id, minutes(3))).conversation!.unread).toBe(0);
  });

  it("pagine vers le passé et récupère seulement les nouveaux messages", async () => {
    const { lou, claire, id } = await scenario();
    for (let i = 1; i <= 55; i++) await postMessage(c(claire, minutes(i)), id, `Message ${i}`);
    const last = await listMessages(db, lou.actor, id, {}, minutes(60));
    expect(last.items).toHaveLength(50);
    expect(last.hasMore).toBe(true);
    expect(last.items.at(-1)!.body).toBe("Message 55");
    const older = await listMessages(db, lou.actor, id, { before: last.items[0]!.seq }, minutes(60));
    expect(older.items).toHaveLength(7); // 2 messages système + messages 1 à 5
    expect(older.hasMore).toBe(false);
    await postMessage(c(claire, minutes(61)), id, "Nouveau");
    const fresh = await listMessages(db, lou.actor, id, { after: last.items.at(-1)!.seq }, minutes(62));
    expect(fresh.items.map((m) => m.body)).toEqual(["Nouveau"]);
  });

  it("annonce le franco atteint dans la conversation", async () => {
    const { voisin, id } = await scenario();
    await cmd.join(c(voisin, minutes(5)), id, 12_000); // 12 000 + 7 000 + 5 000 + 12 000 ≥ 35 000
    const page = await listMessages(db, voisin.actor, id, {}, minutes(6));
    expect(page.items.map((m) => m.body)).toContain("Franco atteint : chacun peut passer sa commande sur equideos.fr.");
  });
});

describe("blocage, signalement, masquage", () => {
  it("les messages d'un membre bloqué ne sont ni servis ni notifiés", async () => {
    const { lou, claire, hugo, id } = await scenario();
    await db.insert(block).values({ blockerId: lou.id, blockedId: hugo.id });
    await postMessage(c(hugo, minutes(1)), id, "Message de Hugo");
    await postMessage(c(claire, minutes(2)), id, "Message de Claire");
    const page = await listMessages(db, lou.actor, id, {}, minutes(3));
    expect(page.items.map((m) => m.body)).not.toContain("Message de Hugo");
    expect(page.items.map((m) => m.body)).toContain("Message de Claire");
    expect((await notes(lou.id)).length).toBe(1); // seulement pour Claire
    // Dans l'autre sens aussi : Hugo ne voit pas les messages de Lou.
    await postMessage(c(lou, minutes(30)), id, "Message de Lou");
    expect((await listMessages(db, hugo.actor, id, {}, minutes(31))).items.map((m) => m.body)).not.toContain("Message de Lou");
  });

  it("signalement : pas son propre message, une fois par membre, CRC prévenu ; masquage sans effacement", async () => {
    const { lou, claire, id } = await scenario();
    const crc = await makeMember(db, "CRC_Equideos", "22600", { crc: true });
    const m = await postMessage(c(claire, minutes(1)), id, "Texte à signaler");
    await expect(reportMessage(c(claire), m.id, "Je me suis trompée")).rejects.toMatchObject({ status: 422 });
    await reportMessage(c(lou, minutes(2)), m.id, "Propos déplacés");
    await reportMessage(c(lou, minutes(3)), m.id, "Propos déplacés");
    expect(await notes(crc.id, "crc_message_reported")).toHaveLength(1);
    // Le CRC n'a pas accès à la conversation elle-même.
    await expect(listMessages(db, crc.actor, id, {}, minutes(3))).rejects.toMatchObject({ status: 403 });
    await db.transaction((tx) => hideMessage(tx, crc.id, m.id, "Propos déplacés", minutes(4)));
    const hidden = (await listMessages(db, lou.actor, id, {}, minutes(5))).items.find((x) => x.id === m.id)!;
    expect(hidden).toMatchObject({ hidden: true, body: null });
    const [stored] = await ownerDb.select().from(conversationMessage).where(eq(conversationMessage.id, m.id));
    expect(stored!.body).toBe("Texte à signaler");
  });

  it("la base refuse de réécrire ou d'effacer un message avec le rôle applicatif", async () => {
    const { claire, id } = await scenario();
    const m = await postMessage(c(claire, minutes(1)), id, "Original");
    await expect(db.execute(sql`UPDATE conversation_message SET body = 'Réécrit' WHERE id = ${m.id}`)).rejects.toThrow();
    await expect(db.execute(sql`DELETE FROM conversation_message WHERE id = ${m.id}`)).rejects.toThrow();
  });
});

describe("à travers l'API", () => {
  let app: FastifyInstance;
  beforeEach(async () => {
    app ??= await buildApp({ db, logger: false, rateLimit: false });
  });
  const token = async (m: Member) =>
    (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: m.email, password: "mot-de-passe-test" } })).json().token as string;

  it("nettoie le texte, refuse un message vide et n'expose aucun montant individuel", async () => {
    const { lou, claire, id } = await scenario();
    const auth = { authorization: `Bearer ${await token(claire)}` };
    const empty = await app.inject({ method: "POST", url: `/v1/group-orders/${id}/messages`, headers: auth, payload: { body: "  \n\n " } });
    expect(empty.statusCode).toBe(400);
    const ok = await app.inject({ method: "POST", url: `/v1/group-orders/${id}/messages`, headers: auth, payload: { body: "  Bonjour\n\n\n\nà tous\u0007 " } });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().body).toBe("Bonjour\n\nà tous");
    const lauth = { authorization: `Bearer ${await token(lou)}` };
    for (const url of [`/v1/group-orders/${id}/messages`, "/v1/conversations"]) {
      const res = await app.inject({ method: "GET", url, headers: lauth });
      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain("estimateCents");
      expect(res.body).not.toContain("7000");
    }
  });

  it("un compte non connecté ne lit rien", async () => {
    const { id } = await scenario();
    const res = await app.inject({ method: "GET", url: `/v1/group-orders/${id}/messages` });
    expect(res.statusCode).toBe(401);
  });
});

