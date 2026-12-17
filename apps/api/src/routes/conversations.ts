import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { markReadBody, messageBody, messagesQuery, reportBody } from "@equideos/shared";
import type { Db } from "../db/client";
import { requireMember } from "../plugins/auth";
import { registerIdempotency } from "../plugins/idempotency";
import { listConversations, listMessages, markRead, postMessage, reportMessage } from "../services/conversations";

const idParam = z.object({ id: z.uuid() });
const tags = ["Conversations"];

export const conversationRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  registerIdempotency(app, db);

  app.get("/conversations", { schema: { tags } }, async (req) => ({ items: await listConversations(db, requireMember(req)) }));

  app.get("/group-orders/:id/messages", { schema: { tags, params: idParam, querystring: messagesQuery } }, async (req) =>
    listMessages(db, requireMember(req), req.params.id, req.query),
  );

  app.post(
    "/group-orders/:id/messages",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } }, schema: { tags, params: idParam, body: messageBody } },
    async (req, reply) => {
      const message = await postMessage({ db, actor: requireMember(req), requestId: req.id }, req.params.id, req.body.body);
      return reply.code(201).send(message);
    },
  );

  app.post("/group-orders/:id/messages/read", { schema: { tags, params: idParam, body: markReadBody } }, async (req) => {
    await markRead(db, requireMember(req), req.params.id, req.body.upToSeq);
    return { ok: true };
  });

  app.post(
    "/messages/:id/report",
    { config: { rateLimit: { max: 10, timeWindow: "1 hour" } }, schema: { tags, params: idParam, body: reportBody } },
    async (req) => {
      await reportMessage({ db, actor: requireMember(req), requestId: req.id }, req.params.id, req.body.reason);
      return { ok: true };
    },
  );
};
