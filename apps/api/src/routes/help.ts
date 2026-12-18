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
import { AppError } from "../lib/errors";
import { requireMember } from "../plugins/auth";
import { registerIdempotency } from "../plugins/idempotency";
import * as cmd from "../services/help/commands";
import type { Ctx } from "../services/help/core";
import { listHelpConversations, listHelpMessages, markHelpRead, postHelpMessage } from "../services/help/conversation";
import { getHelpView, listHelpNearby, listMyHelps } from "../services/help/queries";
import { PHOTO_MAX_UPLOAD_BYTES, addHelpPhoto, readHelpPhoto, removeHelpPhoto } from "../services/help/photos";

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

  /* Photos d'une offre : corps brut image/*, réencodé côté serveur. Lecture par lien signé (sans jeton de session). */
  app.addContentTypeParser(/^image\//, { parseAs: "buffer", bodyLimit: PHOTO_MAX_UPLOAD_BYTES }, (_req, body, done) => done(null, body));
  app.post(
    "/help/:id/photos",
    { config: { rateLimit: { max: 20, timeWindow: "1 hour" } }, bodyLimit: PHOTO_MAX_UPLOAD_BYTES, schema: { tags, params: idParam } },
    async (req, reply) => {
      if (!Buffer.isBuffer(req.body)) throw new AppError(415, "PHOTO_INVALID", "Envoyez une image (JPEG, PNG, WebP ou HEIC).");
      await addHelpPhoto(ctx(req), req.params.id, req.body);
      return reply.code(201).send(await view(req, req.params.id));
    },
  );
  app.delete("/help/:id/photos/:photoId", { schema: { tags, params: z.object({ id: z.uuid(), photoId: z.uuid() }) } }, async (req) => {
    await removeHelpPhoto(ctx(req), req.params.id, req.params.photoId);
    return view(req, req.params.id);
  });
  // Lien commun à toutes les photos d'annonces ; /help-photos reste accepté pour les liens déjà émis.
  app.get(
    "/photos/:photoId",
    { schema: { tags, params: z.object({ photoId: z.uuid() }), querystring: z.object({ e: z.coerce.number(), s: z.string().max(64) }) } },
    async (req, reply) => {
      const data = await readHelpPhoto(db, req.params.photoId, req.query.e, req.query.s);
      return reply.header("content-type", "image/webp").header("cache-control", "private, max-age=3600").header("x-content-type-options", "nosniff").send(data);
    },
  );
  app.get(
    "/help-photos/:photoId",
    { schema: { tags, params: z.object({ photoId: z.uuid() }), querystring: z.object({ e: z.coerce.number(), s: z.string().max(64) }) } },
    async (req, reply) => {
      const data = await readHelpPhoto(db, req.params.photoId, req.query.e, req.query.s);
      return reply.header("content-type", "image/webp").header("cache-control", "private, max-age=3600").header("x-content-type-options", "nosniff").send(data);
    },
  );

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
