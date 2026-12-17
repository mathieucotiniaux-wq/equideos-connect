import fp from "fastify-plugin";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "../db/client";
import { AppError, unauthorized } from "../lib/errors";
import { resolveSession, type SessionInfo } from "../services/auth";
import type { Actor } from "../services/actor";

declare module "fastify" {
  interface FastifyRequest {
    auth: SessionInfo | null;
  }
}

export const SESSION_COOKIE = "ec_session";

/** Lit la session : en-tête « Authorization: Bearer … » (mobile) ou cookie HttpOnly (web). */
export const authPlugin = fp(async (app, opts: { db: Db }) => {
  app.decorateRequest("auth", null);
  app.addHook("onRequest", async (req) => {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : req.cookies?.[SESSION_COOKIE];
    req.auth = token ? await resolveSession(opts.db, token) : null;
  });
});

/** Exige un compte validé ; renvoie l'acteur. */
export function requireMember(req: FastifyRequest): Actor {
  if (!req.auth) throw unauthorized();
  if (req.auth.status !== "validated")
    throw new AppError(403, "ACCOUNT_NOT_VALIDATED", "Votre compte est en cours de validation par le service client.");
  return { accountId: req.auth.accountId, roles: req.auth.roles };
}

export async function memberGuard(req: FastifyRequest, _reply: FastifyReply) {
  requireMember(req);
}
