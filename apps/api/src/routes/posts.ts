import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { postReportBody } from "@equideos/shared";
import type { Db } from "../db/client";
import { requireMember } from "../plugins/auth";
import { reportPost } from "../services/post-reports";

/** Routes communes aux annonces des services d'entraide (relais, dépannage, Adopt my foal). */
export const postRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  app.post(
    "/posts/:id/report",
    { config: { rateLimit: { max: 10, timeWindow: "1 hour" } }, schema: { tags: ["Annonces"], params: z.object({ id: z.uuid() }), body: postReportBody } },
    async (req, reply) => {
      await reportPost({ db, actor: requireMember(req), requestId: req.id }, req.params.id, req.body.reason, req.body.note);
      return reply.code(201).send({ ok: true });
    },
  );
};
