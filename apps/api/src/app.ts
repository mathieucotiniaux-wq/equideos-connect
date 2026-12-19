import Fastify, { type FastifyError } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { jsonSchemaTransform, serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import type { Db } from "./db/client";
import { config } from "./lib/config";
import { AppError } from "./lib/errors";
import { authPlugin } from "./plugins/auth";
import { authRoutes } from "./routes/auth";
import { adminRoutes } from "./routes/admin";
import { relayRoutes } from "./routes/relays";
import { helpRoutes } from "./routes/help";
import { foalRoutes } from "./routes/foal";
import { postRoutes } from "./routes/posts";
import { reviewRoutes } from "./routes/reviews";
import { legalRoutes } from "./routes/legal";
import { memberRoutes } from "./routes/members";
import { conversationRoutes } from "./routes/conversations";
import { groupOrderRoutes } from "./routes/group-orders";
import { meRoutes } from "./routes/me";

export interface AppOptions {
  db: Db;
  logger?: boolean;
  rateLimit?: boolean;
}

/** Erreur PostgreSQL de contrainte unique : deux actions simultanées sur la même ressource. */
const isUniqueViolation = (e: unknown) => typeof e === "object" && e !== null && "code" in e && (e as { code: string }).code === "23505";

export async function buildApp({ db, logger = true, rateLimit: withRateLimit = true }: AppOptions) {
  const app = Fastify({
    logger: logger ? { level: config.env === "test" ? "warn" : "info", redact: ["req.headers.authorization", "req.headers.cookie"] } : false,
    genReqId: () => crypto.randomUUID(),
    // Derrière le relais HTTPS du serveur en ligne : l'adresse IP du membre vient de X-Forwarded-For.
    trustProxy: process.env.TRUST_PROXY === "true",
  }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(cookie);
  await app.register(cors, { origin: config.corsOrigins, credentials: true, methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] });
  if (withRateLimit) await app.register(rateLimit, { max: 60, timeWindow: "1 minute", keyGenerator: (req) => req.auth?.accountId ?? req.ip });
  await app.register(swagger, {
    openapi: { info: { title: "Équidéos Connect API", version: "1.0.0", description: "API de l'application Équidéos Connect (montants en centimes HT)." } },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: "/docs" });
  await app.register(authPlugin, { db });

  app.setErrorHandler((err: FastifyError | AppError, req, reply) => {
    const send = (status: number, code: string, detail: string, extra: Record<string, unknown> = {}) =>
      reply.code(status).type("application/problem+json").send({ type: "about:blank", status, code, title: detail, detail, ...extra });
    if (err instanceof AppError) return send(err.status, err.code, err.message, err.details ?? {});
    if ((err as FastifyError).validation)
      return send(400, "VALIDATION_ERROR", "Certaines informations sont invalides.", { issues: (err as FastifyError).validation });
    if ((err as FastifyError).statusCode === 429) return send(429, "RATE_LIMITED", "Trop de tentatives. Réessayez dans quelques minutes.");
    if (isUniqueViolation(err)) return send(409, "CONFLICT", "Cette action vient d'être faite. Rechargez la page.");
    req.log.error(err);
    return send(500, "INTERNAL", "Une erreur est survenue. Réessayez plus tard.");
  });

  app.get("/health", async () => ({ ok: true }));
  await app.register(
    async (v1) => {
      await v1.register(authRoutes, { db });
      await v1.register(meRoutes, { db });
      await v1.register(groupOrderRoutes, { db });
      await v1.register(conversationRoutes, { db });
      await v1.register(relayRoutes, { db });
      await v1.register(helpRoutes, { db });
      await v1.register(foalRoutes, { db });
      await v1.register(memberRoutes, { db });
      await v1.register(postRoutes, { db });
      await v1.register(reviewRoutes, { db });
      await v1.register(legalRoutes, { db });
      await v1.register(adminRoutes, { db, prefix: "/admin" });
    },
    { prefix: "/v1" },
  );
  return app;
}
