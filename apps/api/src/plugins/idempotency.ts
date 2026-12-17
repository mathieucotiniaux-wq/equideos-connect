import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { idempotencyKey } from "../db/schema";
import type { Db } from "../db/client";

/**
 * Rejouer une action avec le même en-tête Idempotency-Key renvoie la même réponse sans refaire l'action
 * (double appui, réseau instable). À enregistrer dans un contexte où la session est déjà lue.
 */
export function registerIdempotency(app: FastifyInstance, db: Db) {
  app.addHook("preHandler", async (req, reply) => {
    const key = req.headers["idempotency-key"];
    if (req.method !== "POST" || typeof key !== "string" || !req.auth) return;
    const [hit] = await db
      .select()
      .from(idempotencyKey)
      .where(and(eq(idempotencyKey.accountId, req.auth.accountId), eq(idempotencyKey.key, key)));
    if (hit) {
      reply.header("idempotent-replay", "true");
      return reply.code(hit.statusCode).send(hit.response);
    }
  });
  app.addHook("onSend", async (req, reply, payload) => {
    const key = req.headers["idempotency-key"];
    if (req.method !== "POST" || typeof key !== "string" || !req.auth || reply.getHeader("idempotent-replay")) return payload;
    if (reply.statusCode >= 500 || reply.statusCode === 429) return payload;
    let response: unknown = null;
    try {
      response = typeof payload === "string" && payload ? JSON.parse(payload) : null;
    } catch {
      response = null;
    }
    await db
      .insert(idempotencyKey)
      .values({ accountId: req.auth.accountId, key, route: req.routeOptions.url ?? req.url, statusCode: reply.statusCode, response: response as never })
      .onConflictDoNothing();
    return payload;
  });
}
