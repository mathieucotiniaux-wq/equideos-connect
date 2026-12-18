/**
 * Conformité avec les CGU et la politique de confidentialité : versions acceptées, statut professionnel,
 * fermeture de compte avec archive légale, nettoyage de nuit, export des données.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { LEGAL_VERSIONS, type CreateHelpBody } from "@equideos/shared";
import { buildApp } from "../src/app";
import { account, auditLog, connectionLog, consent, conversationMessage, legalArchive, notification, privateIdentity, profile } from "../src/db/schema";
import { retentionSweep } from "../src/jobs/retention";
import { closeAccount, closureBlockers } from "../src/services/account-closure";
import { exportAccount } from "../src/services/account-export";
import { login } from "../src/services/auth";
import * as orders from "../src/services/group-orders/commands";
import * as help from "../src/services/help/commands";
import { postHelpMessage } from "../src/services/help/conversation";
import { getHelpView } from "../src/services/help/queries";
import { acceptDocuments, pendingDocuments } from "../src/services/legal";
import { DAY, makeMember, setupDb, T0, type Member } from "./helpers";

const { db, ownerDb } = setupDb();
const c = (m: Member, now: Date = T0) => ({ db, actor: m.actor, now });
const YEAR = 365.25 * DAY;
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

describe("textes juridiques", () => {
  it("l'inscription accepte la version en vigueur ; une nouvelle version est redemandée", async () => {
    const lou = await makeMember(db, "Lou_22");
    expect(await pendingDocuments(db, lou.id)).toEqual([]);
    await ownerDb.execute(sql`UPDATE consent SET version = '0.9' WHERE account_id = ${lou.id} AND document = 'cgu'`);
    expect(await pendingDocuments(db, lou.id)).toEqual(["cgu"]);
    await acceptDocuments(db, lou.id, ["cgu"]);
    expect(await pendingDocuments(db, lou.id)).toEqual([]);
    const rows = await db.select().from(consent).where(and(eq(consent.accountId, lou.id), eq(consent.document, "cgu")));
    expect(rows.map((r) => r.version).sort()).toEqual(["0.9", LEGAL_VERSIONS.cgu]);
  });
});

describe("fermeture de compte", () => {
  it("bloquée par une commande groupée en cours ; sinon annonces annulées, profil anonymisé, archive légale", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const { id: order } = await orders.createDraft(c(lou), { postalCode: "22600", deadline: "2027-01-30", estimateCents: 12_000 });
    await orders.publish(c(lou), order);
    await orders.join(c(claire), order, 7_000);
    expect((await closureBlockers(db, claire.id)).map((b) => b.service)).toEqual(["group_order"]);
    await expect(closeAccount(c(claire), "mot-de-passe-test")).rejects.toMatchObject({ code: "CLOSURE_BLOCKED" });

    const { id: post } = await help.createHelp(c(lou), offer);
    const { responseId } = await help.respondHelp(c(claire), post, { message: "Je prends trois sacs, merci !" });
    const lou2 = await makeMember(db, "Hugo");
    await expect(closeAccount(c(lou2), "mauvais")).rejects.toMatchObject({ code: "BAD_PASSWORD" });

    // Claire quitte la commande groupée : plus rien ne bloque.
    await orders.withdraw(c(claire), order);
    await closeAccount(c(claire), "mot-de-passe-test");
    const view = await getHelpView(db, lou.actor, post, T0);
    expect(view.responses?.find((r) => r.id === responseId)?.status ?? "withdrawn").toBe("withdrawn");
    const [a] = await db.select().from(account).where(eq(account.id, claire.id));
    expect(a).toMatchObject({ status: "anonymized" });
    expect(a!.email).not.toContain("claire");
    const [p] = await db.select().from(profile).where(eq(profile.accountId, claire.id));
    expect(p!.pseudo).toMatch(/^Membre_supprime_/);
    const [pi] = await db.select().from(privateIdentity).where(eq(privateIdentity.accountId, claire.id));
    expect(pi).toMatchObject({ firstName: null, lastName: null, phone: null });
    const [arch] = await db.select().from(legalArchive).where(eq(legalArchive.accountId, claire.id));
    expect(arch).toMatchObject({ firstName: "Prénom", lastName: "Nom", email: claire.email, pseudo: "Claire_M", closedBy: "member" });
    await expect(login(db, claire.email, "mot-de-passe-test")).rejects.toMatchObject({ status: 401 });
  });
});

describe("nettoyage de nuit", () => {
  it("avertit puis ferme un compte inactif, vide l'archive à échéance, efface messages, textes, traces et journal", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const old = new Date(T0.getTime() - 3 * YEAR + 10 * DAY); // inactif depuis presque 3 ans
    await ownerDb.execute(sql`UPDATE account SET created_at = ${old.toISOString()}::timestamptz, validated_at = ${old.toISOString()}::timestamptz, last_active_at = NULL WHERE id = ${claire.id}`);
    await ownerDb.execute(sql`UPDATE session SET last_used_at = ${old.toISOString()}::timestamptz WHERE account_id = ${claire.id}`);

    // Annonce close avec une conversation, il y a plus de 12 mois (vue depuis T0 + 13 mois).
    const { id: post } = await help.createHelp(c(lou), offer);
    const { responseId } = await help.respondHelp(c(lou.id === claire.id ? lou : claire), post, { message: "Je prends trois sacs, merci !" });
    await help.retainHelpResponse(c(lou), post, responseId);
    await postHelpMessage(c(lou), post, responseId, "Rendez-vous samedi devant la grange.");
    await help.resolveHelp(c(lou), post);
    await db.insert(connectionLog).values({ accountId: lou.id, at: new Date(T0.getTime() - 400 * DAY), ip: "203.0.113.4" });

    const r1 = await retentionSweep(db, T0);
    expect(r1).toMatchObject({ warned: 1, closedInactive: 0, connectionLogs: 1 });
    expect((await db.select().from(notification).where(eq(notification.event, "account_inactive_warning"))).length).toBe(1);
    expect((await retentionSweep(db, T0)).warned).toBe(0); // une seule fois

    const later = new Date(T0.getTime() + 13 * 30 * DAY);
    const r2 = await retentionSweep(db, later);
    expect(r2.closedInactive).toBe(1);
    expect(r2.messages).toBeGreaterThan(0);
    expect(r2.posts).toBe(1);
    const msgs = await db.select().from(conversationMessage).where(eq(conversationMessage.authorId, lou.id));
    expect(msgs.every((m) => m.purgedAt !== null && m.body.startsWith("Message effacé"))).toBe(true);
    const [h] = await db.execute<{ description: string | null }>(sql`SELECT description FROM help_post WHERE interaction_id = ${post}`);
    expect(h!.description).toBeNull();

    // Archive : coordonnées vidées à 1 an, identité à 5 ans.
    const r3 = await retentionSweep(db, new Date(later.getTime() + 1.1 * YEAR));
    expect(r3.archiveContact).toBe(1);
    const [arch] = await db.select().from(legalArchive).where(eq(legalArchive.accountId, claire.id));
    expect(arch).toMatchObject({ email: null, pseudo: null, firstName: "Prénom" });
    const r4 = await retentionSweep(db, new Date(later.getTime() + 5.1 * YEAR));
    expect(r4.archiveIdentity).toBe(1);
    expect(r4.auditRows).toBeGreaterThan(0);
    expect((await db.select().from(auditLog)).every((l) => l.at.getTime() >= later.getTime() + 2 * YEAR)).toBe(true);
  });

  it("une suppression hors du job reste refusée", async () => {
    await makeMember(db, "Lou_22");
    await expect(db.execute(sql`DELETE FROM audit_log`)).rejects.toThrow();
  });
});

describe("API", () => {
  let app: FastifyInstance;
  beforeEach(async () => {
    app ??= await buildApp({ db, logger: false, rateLimit: false });
  });
  it("textes publics, statut professionnel, consentements, export et fermeture", async () => {
    const cgu = await app.inject({ method: "GET", url: "/v1/legal/cgu" });
    expect(cgu.json()).toMatchObject({ version: LEGAL_VERSIONS.cgu, title: "Conditions générales d'utilisation" });
    expect(cgu.json().markdown).toContain("VITAL CONCEPT");

    const lou = await makeMember(db, "Lou_22");
    const token = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: lou.email, password: "mot-de-passe-test" } })).json().token;
    const h = { authorization: `Bearer ${token}` };
    expect((await db.select().from(connectionLog).where(eq(connectionLog.accountId, lou.id))).length).toBe(1);
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: h })).json()).toMatchObject({ professional: false, pendingDocuments: [] });
    await app.inject({ method: "PATCH", url: "/v1/me/profile", headers: h, payload: { professional: true } });
    expect((await app.inject({ method: "GET", url: "/v1/members/Lou_22", headers: h })).json()).toMatchObject({ professional: true });

    const exp = (await app.inject({ method: "GET", url: "/v1/me/export", headers: h })).json();
    expect(exp.account).toMatchObject({ pseudo: "Lou_22", first_name: "Prénom", professional: true });
    expect(exp.consents).toHaveLength(2);
    expect((await exportAccount(db, lou.id)).connections).toHaveLength(1);

    expect((await app.inject({ method: "GET", url: "/v1/me/closure", headers: h })).json()).toEqual({ blockers: [] });
    expect((await app.inject({ method: "POST", url: "/v1/me/close", headers: h, payload: { password: "mot-de-passe-test" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: h })).statusCode).toBe(401);
  });
});
