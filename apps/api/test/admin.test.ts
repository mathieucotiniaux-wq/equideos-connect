/**
 * Back-office CRC à travers l'API : réservé au CRC, décisions sur les comptes avec motif et journal,
 * signalements, et consultation des montants individuels seulement avec un motif tracé.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { auditLog, conversationMessage, notification } from "../src/db/schema";
import * as cmd from "../src/services/group-orders/commands";
import { postMessage, reportMessage } from "../src/services/conversations";
import { makeMember, setupDb, type Member } from "./helpers";

const { db } = setupDb();
let app: FastifyInstance;
beforeEach(async () => {
  app ??= await buildApp({ db, logger: false, rateLimit: false });
});

async function tokenOf(m: Member) {
  const res = await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: m.email, password: "mot-de-passe-test" } });
  return res.json().token as string;
}
const as = (token: string | null) => ({
  get: (url: string) => app.inject({ method: "GET", url, headers: token ? { authorization: `Bearer ${token}` } : {} }),
  post: (url: string, payload: unknown) => app.inject({ method: "POST", url, payload: payload as never, headers: token ? { authorization: `Bearer ${token}` } : {} }),
});

async function setup() {
  const crc = await makeMember(db, "CRC_Equideos", "22600", { crc: true });
  const lou = await makeMember(db, "Lou_22");
  const claire = await makeMember(db, "Claire_M");
  const pending = await makeMember(db, "Nouveau", "22600", { validate: false });
  return { crc, lou, claire, pending, crcApi: as(await tokenOf(crc)), louApi: as(await tokenOf(lou)) };
}

describe("accès", () => {
  it("réservé au CRC : 401 sans session, 403 pour un membre", async () => {
    const { louApi } = await setup();
    for (const url of ["/v1/admin/dashboard", "/v1/admin/accounts", "/v1/admin/reports", "/v1/admin/group-orders"]) {
      expect((await as(null).get(url)).statusCode, url).toBe(401);
      expect((await louApi.get(url)).statusCode, url).toBe(403);
    }
  });
});

describe("comptes", () => {
  it("valide un compte en attente : statut, journal au nom du CRC, courriel de bienvenue", async () => {
    const { crc, pending, crcApi } = await setup();
    const list = (await crcApi.get("/v1/admin/accounts?status=pending")).json().items;
    expect(list.map((a: { pseudo: string }) => a.pseudo)).toEqual(["Nouveau"]);
    const res = await crcApi.post(`/v1/admin/accounts/${pending.id}/status`, { status: "validated" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "validated", allowedDecisions: ["suspended", "banned"] });
    const [log] = await db.select().from(auditLog).where(and(eq(auditLog.entityId, pending.id), eq(auditLog.action, "set_status")));
    expect(log).toMatchObject({ actorId: crc.id, actorRole: "crc" });
    const [n] = await db.select().from(notification).where(and(eq(notification.accountId, pending.id), eq(notification.event, "account_validated")));
    expect(n).toMatchObject({ emailStatus: "pending" });
    expect((await crcApi.get("/v1/admin/dashboard")).json()).toMatchObject({ pendingAccounts: 0, members: 4 });
  });

  it("refus et suspension exigent un motif ; transition impossible refusée ; pas de décision sur soi-même", async () => {
    const { crc, lou, pending, crcApi } = await setup();
    expect((await crcApi.post(`/v1/admin/accounts/${pending.id}/status`, { status: "refused" })).json().code).toBe("REASON_REQUIRED");
    expect((await crcApi.post(`/v1/admin/accounts/${pending.id}/status`, { status: "suspended", reason: "Pas possible ici" })).statusCode).toBe(409);
    expect((await crcApi.post(`/v1/admin/accounts/${crc.id}/status`, { status: "suspended", reason: "Essai sur soi" })).json().code).toBe("SELF_DECISION");
    expect((await crcApi.post(`/v1/admin/accounts/${pending.id}/status`, { status: "refused", reason: "Adresse e-mail jetable" })).statusCode).toBe(200);
    expect((await crcApi.get(`/v1/admin/accounts/${lou.id}`)).json()).toMatchObject({ pseudo: "Lou_22", allowedDecisions: ["suspended", "banned"] });
  });

  it("une suspension coupe immédiatement les sessions du membre", async () => {
    const { lou, louApi, crcApi } = await setup();
    expect((await louApi.get("/v1/me")).statusCode).toBe(200);
    await crcApi.post(`/v1/admin/accounts/${lou.id}/status`, { status: "suspended", reason: "Propos insultants répétés" });
    expect((await louApi.get("/v1/me")).statusCode).toBe(401);
    const history = (await crcApi.get(`/v1/admin/accounts/${lou.id}`)).json().history;
    expect(history[0]).toMatchObject({ action: "set_status", reason: "Propos insultants répétés", actor: "CRC_Equideos" });
  });
});

describe("signalements", () => {
  it("masque un message signalé, ou classe sans suite ; une seule décision", async () => {
    const { lou, claire, crcApi } = await setup();
    const { id } = await cmd.createDraft({ db, actor: lou.actor }, { postalCode: "22600", deadline: "2027-01-30", estimateCents: 9_000 });
    await cmd.publish({ db, actor: lou.actor }, id);
    await cmd.join({ db, actor: claire.actor }, id, 5_000);
    const bad = await postMessage({ db, actor: claire.actor }, id, "Message insultant");
    const ok = await postMessage({ db, actor: claire.actor }, id, "Message correct");
    await reportMessage({ db, actor: lou.actor }, bad.id, "Insulte envers moi");
    await reportMessage({ db, actor: lou.actor }, ok.id, "Je me suis trompé");
    const open = (await crcApi.get("/v1/admin/reports")).json().items;
    expect(open).toHaveLength(2);
    expect(open[0]).toMatchObject({ reporter: "Lou_22", author: { pseudo: "Claire_M" }, message: { body: "Message insultant" } });
    const hideRes = await crcApi.post(`/v1/admin/reports/${open[0].id}/decision`, { decision: "hide", reason: "Insulte caractérisée" });
    expect(hideRes.statusCode).toBe(200);
    expect((await crcApi.post(`/v1/admin/reports/${open[0].id}/decision`, { decision: "dismiss", reason: "Deuxième essai" })).statusCode).toBe(409);
    await crcApi.post(`/v1/admin/reports/${open[1].id}/decision`, { decision: "dismiss", reason: "Message correct" });
    const [m] = await db.select().from(conversationMessage).where(eq(conversationMessage.id, bad.id));
    expect(m!.hiddenAt).not.toBeNull();
    const [m2] = await db.select().from(conversationMessage).where(eq(conversationMessage.id, ok.id));
    expect(m2!.hiddenAt).toBeNull();
    expect((await crcApi.get("/v1/admin/reports")).json().items).toHaveLength(0);
    expect((await crcApi.get("/v1/admin/reports?state=handled")).json().items.map((r: { decision: string }) => r.decision).sort()).toEqual(["dismissed", "hidden"]);
  });
});

describe("commandes groupées", () => {
  it("recherche par identifiant EC ; montants individuels seulement avec un motif, tracé au journal", async () => {
    const { crc, lou, claire, crcApi } = await setup();
    const { id, ecCode } = await cmd.createDraft({ db, actor: lou.actor }, { postalCode: "22600", deadline: "2027-01-30", estimateCents: 9_000 });
    await cmd.publish({ db, actor: lou.actor }, id);
    await cmd.join({ db, actor: claire.actor }, id, 5_000);
    const found = (await crcApi.get(`/v1/admin/group-orders?q=${ecCode.toLowerCase()}`)).json().items;
    expect(found.map((o: { id: string }) => o.id)).toEqual([id]);
    expect(JSON.stringify(found)).not.toContain("estimateCents");
    expect((await crcApi.get(`/v1/admin/group-orders/${id}`)).statusCode).toBe(400);
    const detail = (await crcApi.get(`/v1/admin/group-orders/${id}?reason=${encodeURIComponent("Regroupement de la commande EC")}`)).json();
    expect(detail.participants.map((p: { pseudo: string; estimateCents: number }) => [p.pseudo, p.estimateCents])).toEqual([
      ["Lou_22", 9_000],
      ["Claire_M", 5_000],
    ]);
    const logs = await db.select().from(auditLog).where(and(eq(auditLog.entityId, id), eq(auditLog.action, "crc_view_details")));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actorId: crc.id, reason: "Regroupement de la commande EC" });
    // Le journal de la commande ne garde aucune trace d'une lecture par un membre.
    expect((await db.execute(sql`SELECT count(*)::int AS n FROM audit_log WHERE entity_id = ${id} AND actor_role = 'crc'`))[0]).toEqual({ n: 1 });
  });
});

describe("identité privée", () => {
  it("l'inscription garde nom, prénom, téléphone normalisé et n° client chiffré ; seul le CRC les lit", async () => {
    const { crcApi, louApi } = await setup();
    const payload = {
      email: "anne@test.local", password: "mot-de-passe-long", pseudo: "Anne_K", firstName: " Anne ", lastName: "Kerhervé",
      phone: "+33 6 12 34 56 78", customerNumber: "c-123456", postalCode: "22600", birthDate: "1990-01-01", acceptTerms: true,
    };
    expect((await as(null).post("/v1/auth/register", payload)).statusCode).toBe(202);
    const [row] = await db.execute<{ id: string; first_name: string; phone: string; customer_number_enc: string }>(
      sql`SELECT a.id, p.first_name, p.phone, p.customer_number_enc FROM account a JOIN private_identity p ON p.account_id = a.id WHERE a.email = 'anne@test.local'`,
    );
    expect(row!.first_name).toBe("Anne");
    expect(row!.phone).toBe("0612345678");
    expect(row!.customer_number_enc).not.toContain("123456");

    const detail = (await crcApi.get(`/v1/admin/accounts/${row!.id}`)).json();
    expect(detail.identity).toMatchObject({ firstName: "Anne", lastName: "Kerhervé", phone: "0612345678", customerNumber: "C-123456", customerVerified: false });

    // Rien de tout cela ne sort vers un membre (profil public, liste, carte).
    const leaks = [await louApi.get("/v1/me"), await louApi.get("/v1/group-orders"), await louApi.get("/v1/me/activity")];
    for (const r of leaks) {
      expect(r.statusCode).toBe(200);
      expect(r.body).not.toMatch(/Kerhervé|0612345678|C-123456/);
    }
  });

  it("refuse une inscription sans nom ni prénom, ou avec un téléphone invalide", async () => {
    const base = { email: "x@test.local", password: "mot-de-passe-long", pseudo: "X_1", postalCode: "22600", birthDate: "1990-01-01", acceptTerms: true };
    expect((await as(null).post("/v1/auth/register", base)).statusCode).toBe(400);
    expect((await as(null).post("/v1/auth/register", { ...base, firstName: "A", lastName: "B", phone: "12" })).statusCode).toBe(400);
  });

  it("le CRC confirme le n° client (journal), et ne peut retirer la vérification qu'avec un motif", async () => {
    const { crc, crcApi } = await setup();
    await as(null).post("/v1/auth/register", {
      email: "bob@test.local", password: "mot-de-passe-long", pseudo: "Bob_V", firstName: "Bob", lastName: "Vallée",
      customerNumber: "C987654", postalCode: "22600", birthDate: "1990-01-01", acceptTerms: true,
    });
    const id = (await db.execute<{ id: string }>(sql`SELECT id FROM account WHERE email = 'bob@test.local'`))[0]!.id;
    const ok = await crcApi.post(`/v1/admin/accounts/${id}/customer`, { verified: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().identity.customerVerified).toBe(true);
    expect((await crcApi.post(`/v1/admin/accounts/${id}/customer`, { verified: false })).statusCode).toBe(422);
    const logs = await db.select().from(auditLog).where(and(eq(auditLog.entityId, id), eq(auditLog.action, "customer_verified")));
    expect(logs[0]!.actorId).toBe(crc.id);
  });

  it("refuse la vérification si aucun n° client n'a été donné", async () => {
    const { lou, crcApi } = await setup();
    expect((await crcApi.post(`/v1/admin/accounts/${lou.id}/customer`, { verified: true })).statusCode).toBe(409);
  });
});
