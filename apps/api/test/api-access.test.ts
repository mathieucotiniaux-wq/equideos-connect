/**
 * Droits d'accès par route, à travers l'API réelle : aucun montant individuel ne sort vers un autre membre,
 * une commande invisible renvoie 404, un compte non validé ne fait rien.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { makeMember, setupDb, type Member } from "./helpers";
import * as cmd from "../src/services/group-orders/commands";
import { addDaysYmd, parisYmd } from "@equideos/shared";

const { db } = setupDb();
let app: FastifyInstance;
const tokens = new Map<string, string>();

beforeEach(async () => {
  app ??= await buildApp({ db, logger: false, rateLimit: false });
  tokens.clear();
});

async function login(m: Member): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: m.email, password: "mot-de-passe-test" } });
  expect(res.statusCode).toBe(200);
  return res.json().token;
}
const call = async (m: Member | null, method: "GET" | "POST" | "PATCH", url: string, payload?: unknown, headers: Record<string, string> = {}) => {
  const token = m ? (tokens.get(m.id) ?? (await login(m))) : null;
  if (m && token) tokens.set(m.id, token);
  return app.inject({ method, url, payload: payload as never, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
};

/** Tous les montants individuels trouvés dans une réponse JSON (clés estimateCents). */
function estimatesIn(value: unknown, path = "$"): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => estimatesIn(v, `${path}[${i}]`));
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([k, v]) => (k === "estimateCents" ? [path + "." + k] : estimatesIn(v, `${path}.${k}`)));
  return [];
}

async function scenario() {
  const lou = await makeMember(db, "Lou_22");
  const claire = await makeMember(db, "Claire_M");
  const outsider = await makeMember(db, "Voisin", "22460");
  const deadline = addDaysYmd(parisYmd(new Date()), 20);
  const { id } = await cmd.createDraft({ db, actor: lou.actor }, { postalCode: "22600", deadline, estimateCents: 12_000 });
  await cmd.publish({ db, actor: lou.actor }, id);
  await cmd.join({ db, actor: claire.actor }, id, 7_000);
  return { lou, claire, outsider, id };
}

describe("authentification", () => {
  it("répond pareil à l'inscription que l'e-mail existe ou non", async () => {
    const body = { email: "nouveau@test.local", password: "mot-de-passe-long", pseudo: "Nouveau", firstName: "Anne", lastName: "Nouvel", postalCode: "22600", birthDate: "1990-01-01", acceptTerms: true };
    const a = await app.inject({ method: "POST", url: "/v1/auth/register", payload: body });
    const b = await app.inject({ method: "POST", url: "/v1/auth/register", payload: { ...body, pseudo: "Autre" } });
    expect([a.statusCode, b.statusCode]).toEqual([202, 202]);
    expect(a.json()).toEqual(b.json());
  });

  it("refuse les mineurs et les mauvais identifiants", async () => {
    const minor = await app.inject({ method: "POST", url: "/v1/auth/register", payload: { email: "m@test.local", password: "mot-de-passe-long", pseudo: "Mineur", firstName: "Jeune", lastName: "Mineur", postalCode: "22600", birthDate: addDaysYmd(parisYmd(new Date()), -365 * 10), acceptTerms: true } });
    expect(minor.json().code).toBe("MINOR");
    const bad = await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "personne@test.local", password: "x" } });
    expect(bad.statusCode).toBe(401);
  });

  it("bloque toute action d'un compte en attente ou non connecté", async () => {
    const pending = await makeMember(db, "Attente", "22600", { validate: false });
    expect((await call(null, "GET", "/v1/group-orders")).statusCode).toBe(401);
    const res = await call(pending, "GET", "/v1/group-orders");
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("ACCOUNT_NOT_VALIDATED");
    expect((await call(pending, "GET", "/v1/me")).json().status).toBe("pending");
  });

  it("révoque la session à la déconnexion", async () => {
    const m = await makeMember(db, "Sortant");
    expect((await call(m, "POST", "/v1/auth/logout")).statusCode).toBe(204);
    expect((await call(m, "GET", "/v1/group-orders")).statusCode).toBe(401);
  });
});

describe("confidentialité des montants", () => {
  it("un non-participant voit la barre et le nombre, ni pseudos ni montants", async () => {
    const { outsider, id } = await scenario();
    const res = await call(outsider, "GET", `/v1/group-orders/${id}`);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.participants).toBeNull();
    expect(body.totals.totalCents).toBe(19_000);
    expect(body.participantCount).toBe(2);
    expect(estimatesIn(body)).toEqual([]);
    expect(body.allowedActions).toContain("join");
  });

  it("un participant voit pseudos et statuts, et seulement son propre montant", async () => {
    const { claire, lou, id } = await scenario();
    for (const m of [claire, lou]) {
      const body = (await call(m, "GET", `/v1/group-orders/${id}`)).json();
      expect(body.participants.map((p: { pseudo: string }) => p.pseudo).sort()).toEqual(["Claire_M", "Lou_22"]);
      expect(estimatesIn(body)).toEqual(["$.me.estimateCents"]);
      expect(JSON.stringify(body.participants)).not.toMatch(/Cents/);
    }
    for (const url of ["/v1/group-orders?scope=nearby", "/v1/group-orders?scope=mine", "/v1/me/activity", "/v1/me/todo", `/v1/map?bbox=-4,47,-1,49`]) {
      expect(estimatesIn((await call(claire, "GET", url)).json()), url).toEqual([]);
    }
  });

  it("l'historique des montants ne montre que les siens", async () => {
    const { claire, id } = await scenario();
    await call(claire, "PATCH", `/v1/group-orders/${id}/participation`, { estimateCents: 8_000 });
    const items = (await call(claire, "GET", `/v1/group-orders/${id}/participation/history`)).json().items;
    expect(items.map((i: { afterCents: number }) => i.afterCents)).toEqual([7_000, 8_000]);
  });
});

describe("règles d'accès par route", () => {
  it("renvoie 404 pour un brouillon d'un autre membre et refuse les actions réservées", async () => {
    const { lou, claire, outsider, id } = await scenario();
    const { id: draft } = await cmd.createDraft({ db, actor: lou.actor }, { postalCode: "22600", deadline: addDaysYmd(parisYmd(new Date()), 20), estimateCents: 1000 });
    expect((await call(outsider, "GET", `/v1/group-orders/${draft}`)).statusCode).toBe(404);
    expect((await call(outsider, "POST", `/v1/group-orders/${draft}/participation`, { estimateCents: 1000 })).statusCode).toBe(404);
    const cancel = await call(claire, "POST", `/v1/group-orders/${id}/cancel`, { reason: "je ne suis pas l'initiatrice" });
    expect([cancel.statusCode, cancel.json().code]).toEqual([403, "NOT_ALLOWED_FOR_ROLE"]);
    expect((await call(outsider, "POST", `/v1/group-orders/${id}/participation/paid`)).json().code).toBe("PARTICIPATION_STATE");
  });

  it("valide les entrées (montant plafonné à 5 000 € HT)", async () => {
    const { outsider, id } = await scenario();
    const res = await call(outsider, "POST", `/v1/group-orders/${id}/participation`, { estimateCents: 500_001 });
    expect([res.statusCode, res.json().code]).toEqual([400, "VALIDATION_ERROR"]);
  });

  it("rejoue une action avec la même clé d'idempotence sans la refaire", async () => {
    const { outsider, id } = await scenario();
    const h = { "idempotency-key": "cle-unique-1" };
    const a = await call(outsider, "POST", `/v1/group-orders/${id}/participation`, { estimateCents: 3_000 }, h);
    const b = await call(outsider, "POST", `/v1/group-orders/${id}/participation`, { estimateCents: 3_000 }, h);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(b.headers["idempotent-replay"]).toBe("true");
    expect(b.json().order.totals.totalCents).toBe(22_000);
    const c = await call(outsider, "POST", `/v1/group-orders/${id}/participation`, { estimateCents: 3_000 }, { "idempotency-key": "cle-unique-2" });
    expect(c.json().code).toBe("PARTICIPATION_STATE");
  });

  it("publie la documentation OpenAPI", async () => {
    const res = await app.inject({ method: "GET", url: "/docs/json" });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json().paths)).toContain("/v1/group-orders/{id}/participation/placed");
  });
});
