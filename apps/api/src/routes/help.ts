import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  HELP_CATEGORIES,
  HELP_KINDS,
  createHelpBody,
  helpCancelBody,
  helpExtendBody,
  helpResponseBody,
  helpRetainBody,
  markReadBody,
  messageBody,
  messagesQuery,
  updateHelpBody,
} from "@equideos/shared";
import type { Db } from "../db/client";
import { requireMember } from "../plugins/auth";
import { registerIdempotency } from "../plugins/idempotency";
import * as cmd from "../services/help/commands";
import type { Ctx } from "../services/help/core";
import { listHelpConversations, listHelpMessages, markHelpRead, postHelpMessage } from "../services/help/conversation";
import { getHelpView, listHelpNearby, listMyHelps } from "../services/help/queries";

const idParam = z.object({ id: z.uuid() });
const convParams = z.object({ id: z.uuid(), responseId: z.uuid() });
const tags = ["Se dépanner"];

/** Se dépanner : toutes les règles sont dans services/help et la machine à états partagée. */
export const helpRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  registerIdempotency(app, db);
  const ctx = (req: Parameters<typeof requireMember>[0]): Ctx => ({ db, actor: requireMember(req), requestId: req.id });
  const view = (req: Parameters<typeof requireMember>[0], id: string) => getHelpView(db, requireMember(req), id);

  app.get(
    "/help",
    {
      schema: {
        tags,
        querystring: z.object({ scope: z.enum(["nearby", "mine"]).default("nearby"), kind: z.enum(HELP_KINDS).optional(), category: z.enum(HELP_CATEGORIES).optional() }),
      },
    },
    async (req) => {
      const actor = requireMember(req);
      const { scope, ...f } = req.query;
      return { items: scope === "mine" ? await listMyHelps(db, actor) : await listHelpNearby(db, actor, f) };
    },
  );

  app.post("/help", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } }, schema: { tags, body: createHelpBody } }, async (req, reply) =>
    reply.code(201).send(await cmd.createHelp(ctx(req), req.body)),
  );

  app.get("/help/conversations", { schema: { tags } }, async (req) => ({ items: await listHelpConversations(db, requireMember(req)) }));

  app.get("/help/:id", { schema: { tags, params: idParam } }, async (req) => view(req, req.params.id));

  app.patch("/help/:id", { schema: { tags, params: idParam, body: updateHelpBody } }, async (req) => {
    const res = await cmd.updateHelp(ctx(req), req.params.id, req.body);
    return { ...(await view(req, req.params.id)), review: res.review };
  });
  app.post("/help/:id/extend", { schema: { tags, params: idParam, body: helpExtendBody } }, async (req) => {
    await cmd.extendHelp(ctx(req), req.params.id, req.body.deadline);
    return view(req, req.params.id);
  });
  app.post("/help/:id/responses", { schema: { tags, params: idParam, body: helpResponseBody } }, async (req, reply) => {
    await cmd.respondHelp(ctx(req), req.params.id, req.body);
    return reply.code(201).send(await view(req, req.params.id));
  });
  app.put("/help/:id/responses/mine", { schema: { tags, params: idParam, body: helpResponseBody } }, async (req) => {
    await cmd.editHelpResponse(ctx(req), req.params.id, req.body);
    return view(req, req.params.id);
  });
  app.post("/help/:id/withdraw", { schema: { tags, params: idParam } }, async (req) => {
    await cmd.withdrawHelpResponse(ctx(req), req.params.id);
    return view(req, req.params.id);
  });
  app.post("/help/:id/retain", { schema: { tags, params: idParam, body: helpRetainBody } }, async (req) => {
    await cmd.retainHelpResponse(ctx(req), req.params.id, req.body.responseId);
    return view(req, req.params.id);
  });
  app.post("/help/:id/unretain", { schema: { tags, params: idParam, body: helpRetainBody } }, async (req) => {
    await cmd.unretainHelpResponse(ctx(req), req.params.id, req.body.responseId);
    return view(req, req.params.id);
  });
  app.post("/help/:id/resolve", { schema: { tags, params: idParam } }, async (req) => {
    await cmd.resolveHelp(ctx(req), req.params.id);
    return view(req, req.params.id);
  });
  app.post("/help/:id/cancel", { schema: { tags, params: idParam, body: helpCancelBody } }, async (req) => {
    await cmd.cancelHelp(ctx(req), req.params.id, req.body.reason, req.body.note);
    return view(req, req.params.id);
  });

  /* Conversation privée d'une réponse (initiateur et répondant seulement). */
  app.get("/help/:id/responses/:responseId/messages", { schema: { tags, params: convParams, querystring: messagesQuery } }, async (req) =>
    listHelpMessages(db, requireMember(req), req.params.id, req.params.responseId, req.query),
  );
  app.post(
    "/help/:id/responses/:responseId/messages",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } }, schema: { tags, params: convParams, body: messageBody } },
    async (req, reply) => reply.code(201).send(await postHelpMessage(ctx(req), req.params.id, req.params.responseId, req.body.body)),
  );
  app.post("/help/:id/responses/:responseId/messages/read", { schema: { tags, params: convParams, body: markReadBody } }, async (req) => {
    await markHelpRead(db, requireMember(req), req.params.id, req.params.responseId, req.body.upToSeq);
    return { ok: true };
  });
};
