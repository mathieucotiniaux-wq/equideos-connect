import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { FOAL_KINDS, createFoalBody, foalCancelBody, foalProposeBody, foalResponseBody, markReadBody, messageBody, messagesQuery, updateFoalBody } from "@equideos/shared";
import type { Db } from "../db/client";
import { AppError } from "../lib/errors";
import { requireMember } from "../plugins/auth";
import { registerIdempotency } from "../plugins/idempotency";
import * as cmd from "../services/foal/commands";
import type { Ctx } from "../services/foal/core";
import { listFoalConversations, listFoalMessages, markFoalRead, postFoalMessage } from "../services/foal/conversation";
import { getFoalView, listFoalNearby, listMyFoals } from "../services/foal/queries";
import { PHOTO_MAX_UPLOAD_BYTES } from "../services/photos";

const idParam = z.object({ id: z.uuid() });
const convParams = z.object({ id: z.uuid(), responseId: z.uuid() });
const tags = ["Adopt my foal"];

/** Adopt my foal : toutes les règles sont dans services/foal et la machine à états partagée (packages/shared/src/foal.ts). */
export const foalRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  registerIdempotency(app, db);
  const ctx = (req: Parameters<typeof requireMember>[0]): Ctx => ({ db, actor: requireMember(req), requestId: req.id });
  const view = (req: Parameters<typeof requireMember>[0], id: string) => getFoalView(db, requireMember(req), id);

  app.get(
    "/foals",
    { schema: { tags, querystring: z.object({ scope: z.enum(["nearby", "mine"]).default("nearby"), kind: z.enum(FOAL_KINDS).optional() }) } },
    async (req) => {
      const actor = requireMember(req);
      const { scope, ...f } = req.query;
      return { items: scope === "mine" ? await listMyFoals(db, actor) : await listFoalNearby(db, actor, f) };
    },
  );

  app.post("/foals", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } }, schema: { tags, body: createFoalBody } }, async (req, reply) =>
    reply.code(201).send(await cmd.createFoal(ctx(req), req.body)),
  );

  app.get("/foals/conversations", { schema: { tags } }, async (req) => ({ items: await listFoalConversations(db, requireMember(req)) }));

  app.get("/foals/:id", { schema: { tags, params: idParam } }, async (req) => view(req, req.params.id));

  app.patch("/foals/:id", { schema: { tags, params: idParam, body: updateFoalBody } }, async (req) => {
    await cmd.updateFoal(ctx(req), req.params.id, req.body);
    return view(req, req.params.id);
  });
  app.post("/foals/:id/extend", { schema: { tags, params: idParam } }, async (req) => {
    await cmd.extendFoal(ctx(req), req.params.id);
    return view(req, req.params.id);
  });
  app.post("/foals/:id/responses", { schema: { tags, params: idParam, body: foalResponseBody } }, async (req, reply) => {
    await cmd.respondFoal(ctx(req), req.params.id, req.body.message);
    return reply.code(201).send(await view(req, req.params.id));
  });
  app.put("/foals/:id/responses/mine", { schema: { tags, params: idParam, body: foalResponseBody } }, async (req) => {
    await cmd.editFoalResponse(ctx(req), req.params.id, req.body.message);
    return view(req, req.params.id);
  });
  app.post("/foals/:id/withdraw", { schema: { tags, params: idParam } }, async (req) => {
    await cmd.withdrawFoalResponse(ctx(req), req.params.id);
    return view(req, req.params.id);
  });
  app.post("/foals/:id/propose", { schema: { tags, params: idParam, body: foalProposeBody } }, async (req) => {
    await cmd.proposeFoal(ctx(req), req.params.id, req.body.responseId);
    return view(req, req.params.id);
  });
  app.post("/foals/:id/cancel-proposal", { schema: { tags, params: idParam } }, async (req) => {
    await cmd.cancelFoalProposal(ctx(req), req.params.id);
    return view(req, req.params.id);
  });
  app.post("/foals/:id/accept", { schema: { tags, params: idParam } }, async (req) => {
    await cmd.acceptFoalProposal(ctx(req), req.params.id);
    return view(req, req.params.id);
  });
  app.post("/foals/:id/decline", { schema: { tags, params: idParam } }, async (req) => {
    await cmd.declineFoalProposal(ctx(req), req.params.id);
    return view(req, req.params.id);
  });
  app.post("/foals/:id/cancel", { schema: { tags, params: idParam, body: foalCancelBody } }, async (req) => {
    await cmd.cancelFoal(ctx(req), req.params.id, req.body.reason, req.body.note);
    return view(req, req.params.id);
  });

  /* Photos : corps brut image/*, réencodé côté serveur. Lecture par lien signé (route commune /v1/photos). */
  app.addContentTypeParser(/^image\//, { parseAs: "buffer", bodyLimit: PHOTO_MAX_UPLOAD_BYTES }, (_req, body, done) => done(null, body));
  app.post(
    "/foals/:id/photos",
    { config: { rateLimit: { max: 20, timeWindow: "1 hour" } }, bodyLimit: PHOTO_MAX_UPLOAD_BYTES, schema: { tags, params: idParam } },
    async (req, reply) => {
      if (!Buffer.isBuffer(req.body)) throw new AppError(415, "PHOTO_INVALID", "Envoyez une image (JPEG, PNG, WebP ou HEIC).");
      await cmd.addFoalPhoto(ctx(req), req.params.id, req.body);
      return reply.code(201).send(await view(req, req.params.id));
    },
  );
  app.delete("/foals/:id/photos/:photoId", { schema: { tags, params: z.object({ id: z.uuid(), photoId: z.uuid() }) } }, async (req) => {
    await cmd.removeFoalPhoto(ctx(req), req.params.id, req.params.photoId);
    return view(req, req.params.id);
  });

  /* Conversation privée d'une réponse (initiateur et répondant seulement). */
  app.get("/foals/:id/responses/:responseId/messages", { schema: { tags, params: convParams, querystring: messagesQuery } }, async (req) =>
    listFoalMessages(db, requireMember(req), req.params.id, req.params.responseId, req.query),
  );
  app.post(
    "/foals/:id/responses/:responseId/messages",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } }, schema: { tags, params: convParams, body: messageBody } },
    async (req, reply) => reply.code(201).send(await postFoalMessage(ctx(req), req.params.id, req.params.responseId, req.body.body)),
  );
  app.post("/foals/:id/responses/:responseId/messages/read", { schema: { tags, params: convParams, body: markReadBody } }, async (req) => {
    await markFoalRead(db, requireMember(req), req.params.id, req.params.responseId, req.body.upToSeq);
    return { ok: true };
  });
};
