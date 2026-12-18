import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { AppError } from "../lib/errors";
import { requireMember } from "../plugins/auth";
import { trustCounters } from "../services/relays/core";
import { listMemberReviews } from "../services/reviews";

/**
 * Profil public d'un membre : pseudo, commune, ancienneté et compteurs factuels sur 12 mois et avis publiés (36 mois).
 * Jamais de nom, de téléphone, de n° client ni de note globale. Invisible (404) en cas de blocage.
 */
export const memberRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  app.get("/members/:pseudo", { schema: { tags: ["Compte"], params: z.object({ pseudo: z.string().min(1).max(40) }) } }, async (req) => {
    const me = requireMember(req).accountId;
    const [p] = await db.execute<{ id: string; pseudo: string; bio: string | null; professional: boolean; commune: string; department: string; since: Date }>(sql`
      SELECT a.id, p.pseudo, p.bio, p.professional, c.name AS commune, c.department, coalesce(a.validated_at, a.created_at) AS since
      FROM profile p JOIN account a ON a.id = p.account_id JOIN commune c ON c.insee = p.commune_insee
      WHERE p.pseudo = ${req.params.pseudo} AND a.status = 'validated'
        AND NOT EXISTS (SELECT 1 FROM block b WHERE (b.blocker_id = ${me} AND b.blocked_id = a.id) OR (b.blocker_id = a.id AND b.blocked_id = ${me}))`);
    if (!p) throw new AppError(404, "NOT_FOUND", "Ce membre n'existe pas ou n'est plus visible.");
    return {
      pseudo: p.pseudo,
      bio: p.bio,
      professional: p.professional,
      commune: `${p.commune} (${p.department})`,
      memberSince: new Date(p.since).toISOString().slice(0, 7),
      isMe: p.id === me,
      counters: (await trustCounters(db, [p.id], new Date())).get(p.id)!,
      reviews: await listMemberReviews(db, p.id, me),
    };
  });
};
