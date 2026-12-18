import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { PROFILE_ACTIVITIES, notificationPreferencesBody, postalCodeSchema } from "@equideos/shared";
import { account, notification, profile } from "../db/schema";
import type { Db } from "../db/client";
import { AppError, unauthorized } from "../lib/errors";
import { requireMember } from "../plugins/auth";
import { setPushToken } from "../services/auth";
import { listMine, todo } from "../services/group-orders/queries";
import { findCommuneByPostalCode } from "../services/zones";
import { PREFERENCE_SERVICES, memberPreferences, savePreferences } from "../services/notify";

export const meRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  /** Accessible aussi aux comptes en attente : l'écran « Compte en validation » en a besoin. */
  app.get("/me", { schema: { tags: ["Compte"] } }, async (req) => {
    if (!req.auth) throw unauthorized();
    const [row] = await db
      .select({ email: account.email, status: account.status, roles: account.roles, pseudo: profile.pseudo, bio: profile.bio, postalCode: profile.postalCode, radiusKm: profile.radiusKm, activities: profile.activities })
      .from(account)
      .innerJoin(profile, eq(profile.accountId, account.id))
      .where(eq(account.id, req.auth.accountId));
    return row;
  });

  app.patch(
    "/me/profile",
    { schema: { tags: ["Compte"], body: z.object({ bio: z.string().trim().max(500).optional(), postalCode: postalCodeSchema.optional(), radiusKm: z.number().int().min(5).max(100).optional(),
          /** Ma structure : sport, loisir, élevage, retraite. */
          activities: z.array(z.enum(PROFILE_ACTIVITIES)).max(4).optional(),
        }),
      },
    },
    async (req) => {
      const actor = requireMember(req);
      const patch: Partial<typeof profile.$inferInsert> = { updatedAt: new Date() };
      if (req.body.bio !== undefined) patch.bio = req.body.bio || null;
      if (req.body.radiusKm !== undefined) patch.radiusKm = req.body.radiusKm;
      if (req.body.activities !== undefined) patch.activities = [...new Set(req.body.activities)];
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
};
