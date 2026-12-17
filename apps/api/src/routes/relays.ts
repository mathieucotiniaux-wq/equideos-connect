import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { createRelayBody, markReadBody, messageBody, messagesQuery, reasonBody, relayResponseBody, relaySelectBody, updateRelayBody } from "@equideos/shared";
import type { Db } from "../db/client";
import { requireMember } from "../plugins/auth";
import { registerIdempotency } from "../plugins/idempotency";
import * as cmd from "../services/relays/commands";
import type { Ctx } from "../services/relays/core";
import { listPrivateMessages, listRelayConversations, markPrivateRead, postPrivateMessage } from "../services/relays/conversation";
import { getRelayView, listMyRelays, listRelaysNearby } from "../services/relays/queries";

const idParam = z.object({ id: z.uuid() });
const convParams = z.object({ id: z.uuid(), responseId: z.uuid() });
const tags = ["Trouver un relais"];

/** Trouver un relais : toutes les règles sont dans services/relays et la machine à états partagée. */
export const relayRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  registerIdempotency(app, db);
  const ctx = (req: Parameters<typeof requireMember>[0]): Ctx => ({ db, actor: requireMember(req), requestId: req.id });

  app.get("/relays", { schema: { tags, querystring: z.object({ scope: z.enum(["nearby", "mine"]).default("nearby") }) } }, async (req) => {
    const actor = requireMember(req);
    return { items: req.query.scope === "mine" ? await listMyRelays(db, actor) : await listRelaysNearby(db, actor) };
  });

  app.post("/relays", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } }, schema: { tags, body: createRelayBody } }, async (req, reply) =>
    reply.code(201).send(await cmd.createRelay(ctx(req), req.body)),
  );

  app.get("/relays/conversations", { schema: { tags } }, async (req) => ({ items: await listRelayConversations(db, requireMember(req)) }));

  app.get("/relays/:id", { schema: { tags, params: idParam } }, async (req) => getRelayView(db, requireMember(req), req.params.id));

  app.patch("/relays/:id", { schema: { tags, params: idParam, body: updateRelayBody } }, async (req) => {
    const res = await cmd.updateRelay(ctx(req), req.params.id, req.body);
    return { ...(await getRelayView(db, requireMember(req), req.params.id)), warnings: res.warnings };
  });

  const view = (req: Parameters<typeof requireMember>[0], id: string) => getRelayView(db, requireMember(req), id);

  app.post("/relays/:id/responses", { schema: { tags, params: idParam, body: relayResponseBody } }, async (req, reply) => {
    await cmd.respond(ctx(req), req.params.id, req.body);
    return reply.code(201).send(await view(req, req.params.id));
  });
  app.put("/relays/:id/responses/mine", { schema: { tags, params: idParam, body: relayResponseBody } }, async (req) => {
    await cmd.editResponse(ctx(req), req.params.id, req.body);
    return view(req, req.params.id);
  });
  app.post("/relays/:id/select", { schema: { tags, params: idParam, body: relaySelectBody } }, async (req) => {
    await cmd.selectResponse(ctx(req), req.params.id, req.body.responseId);
    return view(req, req.params.id);
  });

  for (const [verb, run] of [
    ["withdraw", cmd.withdrawResponse],
    ["unselect", cmd.unselectResponse],
    ["confirm", cmd.confirm],
    ["decline", cmd.decline],
    ["done", cmd.declareDone],
    ["absent", cmd.reportAbsent],
  ] as const) {
    app.post(`/relays/:id/${verb}`, { schema: { tags, params: idParam } }, async (req) => {
      await run(ctx(req), req.params.id);
      return view(req, req.params.id);
    });
  }
  for (const [verb, run] of [
    ["cancel", cmd.cancelRelay],
    ["back-out", cmd.backOut],
    ["contest", cmd.contest],
  ] as const) {
    app.post(`/relays/:id/${verb}`, { schema: { tags, params: idParam, body: reasonBody } }, async (req) => {
      await run(ctx(req), req.params.id, req.body.reason);
      return view(req, req.params.id);
    });
  }

  /* Conversation privée d'une réponse (initiateur et candidat seulement). */
  app.get("/relays/:id/responses/:responseId/messages", { schema: { tags, params: convParams, querystring: messagesQuery } }, async (req) =>
    listPrivateMessages(db, requireMember(req), req.params.id, req.params.responseId, req.query),
  );
  app.post(
    "/relays/:id/responses/:responseId/messages",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } }, schema: { tags, params: convParams, body: messageBody } },
    async (req, reply) => reply.code(201).send(await postPrivateMessage(ctx(req), req.params.id, req.params.responseId, req.body.body)),
  );
  app.post("/relays/:id/responses/:responseId/messages/read", { schema: { tags, params: convParams, body: markReadBody } }, async (req) => {
    await markPrivateRead(db, requireMember(req), req.params.id, req.params.responseId, req.body.upToSeq);
    return { ok: true };
  });
};
