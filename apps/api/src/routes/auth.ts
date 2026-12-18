import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { loginBody, registerBody } from "@equideos/shared";
import type { Db } from "../db/client";
import { config } from "../lib/config";
import { unauthorized } from "../lib/errors";
import { SESSION_COOKIE } from "../plugins/auth";
import { login, logout, register } from "../services/auth";

export const authRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  const strict = { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } };

  app.post("/auth/register", { ...strict, schema: { tags: ["Compte"], body: registerBody } }, async (req, reply) => {
    await register(db, req.body);
    // Même réponse que l'e-mail existe déjà ou non.
    return reply.code(202).send({ message: "Si cette adresse est nouvelle, votre compte est créé et attend la validation du service client." });
  });

  app.post(
    "/auth/login",
    { ...strict, schema: { tags: ["Compte"], body: loginBody.extend({ deviceLabel: z.string().max(80).optional(), useCookie: z.boolean().optional() }) } },
    async (req, reply) => {
      const { token, status } = await login(db, req.body.email, req.body.password, req.body.deviceLabel, { ip: req.ip, userAgent: req.headers["user-agent"] });
      if (req.body.useCookie) {
        reply.setCookie(SESSION_COOKIE, token, { httpOnly: true, secure: config.cookieSecure, sameSite: "lax", path: "/", maxAge: config.sessionIdleDays * 86_400 });
        return { status };
      }
      return { token, status };
    },
  );

  app.post("/auth/logout", { schema: { tags: ["Compte"] } }, async (req, reply) => {
    if (!req.auth) throw unauthorized();
    await logout(db, req.auth.sessionId);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return reply.code(204).send();
  });
};
