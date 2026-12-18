import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { reviewBody, reviewReplyBody, reviewReportBody } from "@equideos/shared";
import type { Db } from "../db/client";
import { requireMember } from "../plugins/auth";
import { listPendingReviews, replyReview, reportReview, writeReview } from "../services/reviews";

const idParam = z.object({ id: z.uuid() });
const tags = ["Avis"];

/** Avis entre membres : toutes les règles sont dans services/reviews.ts. */
export const reviewRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  const ctx = (req: Parameters<typeof requireMember>[0]) => ({ db, actor: requireMember(req), requestId: req.id });
  app.get("/reviews/pending", { schema: { tags } }, async (req) => ({ items: await listPendingReviews(db, requireMember(req)) }));
  app.post("/reviews", { config: { rateLimit: { max: 20, timeWindow: "1 hour" } }, schema: { tags, body: reviewBody } }, async (req, reply) =>
    reply.code(201).send(await writeReview(ctx(req), req.body.interactionId, req.body.subjectId, req.body.body)),
  );
  app.post("/reviews/:id/reply", { schema: { tags, params: idParam, body: reviewReplyBody } }, async (req) => {
    await replyReview(ctx(req), req.params.id, req.body.body);
    return { ok: true };
  });
  app.post("/reviews/:id/report", { schema: { tags, params: idParam, body: reviewReportBody } }, async (req) => {
    await reportReview(ctx(req), req.params.id, req.body.reason);
    return { ok: true };
  });
};
