import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { PROFILE_ACTIVITIES, acceptDocumentsBody, closeAccountBody, notificationPreferencesBody, postalCodeSchema } from "@equideos/shared";
import { closeAccount, closureBlockers } from "../services/account-closure";
import { exportAccount } from "../services/account-export";
import { acceptDocuments, pendingDocuments } from "../services/legal";
import { contestDecision, listMyDecisions } from "../services/moderation";
import { contestBody } from "@equideos/shared";
import { account, notification, profile } from "../db/schema";
import type { Db } from "../db/client";
import { AppError, unauthorized } from "../lib/errors";
import { SESSION_COOKIE, requireMember } from "../plugins/auth";
import { setPushToken } from "../services/auth";
import { listMine, todo } from "../services/group-orders/queries";
import { findCommuneByPostalCode } from "../services/zones";
import { PREFERENCE_SERVICES, memberPreferences, savePreferences } from "../services/notify";

export const meRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  /** Accessible aussi aux comptes en attente : l'écran « Compte en validation » en a besoin. */
  app.get("/me", { schema: { tags: ["Compte"] } }, async (req) => {
    if (!req.auth) throw unauthorized();
    const [row] = await db
      .select({ email: account.email, status: account.status, roles: account.roles, pseudo: profile.pseudo, bio: profile.bio, postalCode: profile.postalCode, radiusKm: profile.radiusKm, activities: profile.activities, professional: profile.professional })
      .from(account)
      .innerJoin(profile, eq(profile.accountId, account.id))
      .where(eq(account.id, req.auth.accountId));
    // Textes juridiques dont la version en vigueur n'est pas encore acceptée : l'app demande l'accord.
    return { ...row, pendingDocuments: await pendingDocuments(db, req.auth.accountId) };
  });

  app.post("/me/consents", { schema: { tags: ["Compte"], body: acceptDocumentsBody } }, async (req) => {
    if (!req.auth) throw unauthorized();
    await acceptDocuments(db, req.auth.accountId, req.body.documents);
    return { pendingDocuments: await pendingDocuments(db, req.auth.accountId) };
  });

  /** Engagements à terminer avant de pouvoir fermer son compte. */
  app.get("/me/closure", { schema: { tags: ["Compte"] } }, async (req) => {
    if (!req.auth) throw unauthorized();
    return { blockers: await closureBlockers(db, req.auth.accountId) };
  });
  app.post("/me/close", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } }, schema: { tags: ["Compte"], body: closeAccountBody } }, async (req, reply) => {
    if (!req.auth) throw unauthorized();
    await closeAccount({ db, actor: { accountId: req.auth.accountId, roles: req.auth.roles } }, req.body.password);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  /** Droit d'accès et de portabilité : toutes mes données en JSON. */
  app.get("/me/export", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } }, schema: { tags: ["Compte"] } }, async (req, reply) => {
    if (!req.auth) throw unauthorized();
    reply.header("content-disposition", 'attachment; filename="mes-donnees-equideos-connect.json"');
    return exportAccount(db, req.auth.accountId);
  });

  app.patch(
    "/me/profile",
    { schema: { tags: ["Compte"], body: z.object({ bio: z.string().trim().max(500).optional(), postalCode: postalCodeSchema.optional(), radiusKm: z.number().int().min(5).max(100).optional(),
          /** Ma structure : sport, loisir, élevage, retraite. */
          activities: z.array(z.enum(PROFILE_ACTIVITIES)).max(4).optional(),
          /** Agit pour son activité professionnelle : mention « Professionnel ». */
          professional: z.boolean().optional(),
        }),
      },
    },
    async (req) => {
      const actor = requireMember(req);
      const patch: Partial<typeof profile.$inferInsert> = { updatedAt: new Date() };
      if (req.body.bio !== undefined) patch.bio = req.body.bio || null;
      if (req.body.radiusKm !== undefined) patch.radiusKm = req.body.radiusKm;
      if (req.body.activities !== undefined) patch.activities = [...new Set(req.body.activities)];
      if (req.body.professional !== undefined) patch.professional = req.body.professional;
      if (req.body.postalCode !== undefined) {
        const c = await findCommuneByPostalCode(db, req.body.postalCode);
        if (!c) throw new AppError(422, "COMMUNE_NOT_FOUND", "Code postal inconnu.");
        Object.assign(patch, { postalCode: req.body.postalCode, communeInsee: c.insee, lat: c.lat, lon: c.lon });
      }
      await db.update(profile).set(patch).where(eq(profile.accountId, actor.accountId));
      return { ok: true };
    },
  );

  app.put("/me/push-token", { schema: { tags: ["Compte"], body: z.object({ token: z.string().max(200).nullable() }) } }, async (req) => {
    requireMember(req);
    await setPushToken(db, req.auth!.sessionId, req.body.token);
    return { ok: true };
  });

  app.get("/me/todo", { schema: { tags: ["Accueil"] } }, async (req) => ({ items: await todo(db, requireMember(req)) }));

  app.get("/me/activity", { schema: { tags: ["Accueil"] } }, async (req) => {
    const actor = requireMember(req);
    const orders = await listMine(db, actor);
    const done = ["terminated", "expired", "cancelled"];
    return {
      current: orders.filter((o) => !done.includes(o.status)).map((o) => ({ service: "group_order", ...o })),
      history: orders.filter((o) => done.includes(o.status)).map((o) => ({ service: "group_order", ...o })),
    };
  });

  const prefQuery = z.object({ service: z.enum(PREFERENCE_SERVICES).default("group_order") });
  app.get("/me/notification-preferences", { schema: { tags: ["Notifications"], querystring: prefQuery } }, async (req) => ({
    items: await memberPreferences(db, requireMember(req).accountId, req.query.service),
  }));

  app.put(
    "/me/notification-preferences",
    { schema: { tags: ["Notifications"], querystring: prefQuery, body: notificationPreferencesBody } },
    async (req) => {
      const actor = requireMember(req);
      await db.transaction((tx) => savePreferences(tx, actor.accountId, req.body.items, req.query.service));
      return { items: await memberPreferences(db, actor.accountId, req.query.service) };
    },
  );

  app.get("/notifications", { schema: { tags: ["Notifications"] } }, async (req) => {
    const actor = requireMember(req);
    const rows = await db
      .select({ id: notification.id, event: notification.event, interactionId: notification.interactionId, payload: notification.payload, createdAt: notification.createdAt, readAt: notification.readAt })
      .from(notification)
      .where(eq(notification.accountId, actor.accountId))
      .orderBy(desc(notification.createdAt))
      .limit(50);
    return { items: rows };
  });

  app.post("/notifications/read", { schema: { tags: ["Notifications"], body: z.object({ ids: z.array(z.uuid()).max(100).optional() }) } }, async (req) => {
    const actor = requireMember(req);
    await db
      .update(notification)
      .set({ readAt: new Date() })
      .where(and(eq(notification.accountId, actor.accountId), isNull(notification.readAt), req.body.ids ? inArray(notification.id, req.body.ids) : sql`true`));
    return { ok: true };
  });

  /** Décisions de modération qui me concernent : accessible aussi à un compte suspendu, pour pouvoir contester. */
  app.get("/me/decisions", async (req) => {
    if (!req.auth) throw unauthorized();
    return { items: await listMyDecisions(db, req.auth.accountId) };
  });
  app.post(
    "/me/decisions/:id/contest",
    { config: { rateLimit: { max: 10, timeWindow: "1 hour" } }, schema: { params: z.object({ id: z.uuid() }), body: contestBody } },
    async (req) => {
      if (!req.auth) throw unauthorized();
      return contestDecision({ db, actor: { accountId: req.auth.accountId, roles: req.auth.roles }, requestId: req.id }, req.params.id, req.body.text);
    },
  );
};
