/**
 * Grille de franco modifiable par le service client. Chaque modification crée une nouvelle version datée :
 * l'ancienne s'arrête à la date d'effet de la nouvelle. Les commandes groupées déjà créées gardent le seuil figé
 * à leur création ; seules les nouvelles commandes prennent la nouvelle grille. Rien n'est effacé.
 */
import { and, asc, desc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { formatEuros, parisYmd, startOfParisDay, type FrancoGridBody } from "@equideos/shared";
import { deliveryZone, francoGridVersion, francoThreshold, postalZoneRule } from "../db/schema";
import type { Db, Tx } from "../db/client";
import { AppError } from "../lib/errors";
import { audit } from "./audit";
import { assertCrc, type AdminCtx } from "./admin";

type Version = typeof francoGridVersion.$inferSelect;

async function versionDetail(tx: Tx | Db, v: Version) {
  const thresholds = await tx
    .select({ zoneCode: deliveryZone.code, label: deliveryZone.label, thresholdCents: francoThreshold.thresholdCents })
    .from(francoThreshold)
    .innerJoin(deliveryZone, eq(deliveryZone.id, francoThreshold.zoneId))
    .where(eq(francoThreshold.gridVersionId, v.id))
    .orderBy(asc(deliveryZone.code));
  const rules = await tx
    .select({ prefix: postalZoneRule.prefix, zoneCode: deliveryZone.code })
    .from(postalZoneRule)
    .innerJoin(deliveryZone, eq(deliveryZone.id, postalZoneRule.zoneId))
    .where(eq(postalZoneRule.gridVersionId, v.id))
    .orderBy(asc(postalZoneRule.prefix));
  const [{ orders }] = (await tx.execute<{ orders: number }>(sql`SELECT count(*)::int AS orders FROM group_order WHERE grid_version_id = ${v.id}`)) as unknown as [
    { orders: number },
  ];
  const [author] = v.createdBy ? await tx.execute<{ pseudo: string }>(sql`SELECT pseudo FROM profile WHERE account_id = ${v.createdBy}`) : [];
  return {
    id: v.id,
    effectiveFrom: v.effectiveFrom.toISOString(),
    effectiveTo: v.effectiveTo?.toISOString() ?? null,
    cancelled: v.effectiveTo !== null && v.effectiveTo.getTime() === v.effectiveFrom.getTime(),
    note: v.note,
    author: author?.pseudo ?? null,
    createdAt: v.createdAt.toISOString(),
    orders: Number(orders),
    thresholds,
    rules,
  };
}

const activeAt = (at: Date) => and(lte(francoGridVersion.effectiveFrom, at), or(isNull(francoGridVersion.effectiveTo), gt(francoGridVersion.effectiveTo, at)));

/** Grille en vigueur, grille à venir (s'il y en a une) et historique. */
export async function francoOverview(db: Db, now: Date = new Date()) {
  const [current] = await db.select().from(francoGridVersion).where(activeAt(now)).orderBy(desc(francoGridVersion.effectiveFrom)).limit(1);
  const [upcoming] = await db
    .select()
    .from(francoGridVersion)
    .where(and(gt(francoGridVersion.effectiveFrom, now), or(isNull(francoGridVersion.effectiveTo), gt(francoGridVersion.effectiveTo, francoGridVersion.effectiveFrom))))
    .orderBy(asc(francoGridVersion.effectiveFrom))
    .limit(1);
  const all = await db.select().from(francoGridVersion).orderBy(desc(francoGridVersion.effectiveFrom), desc(francoGridVersion.createdAt));
  const zones = await db.select({ code: deliveryZone.code, label: deliveryZone.label, active: deliveryZone.active }).from(deliveryZone).orderBy(asc(deliveryZone.code));
  return {
    zones,
    current: current ? await versionDetail(db, current) : null,
    upcoming: upcoming ? await versionDetail(db, upcoming) : null,
    history: await Promise.all(all.map(async (v) => {
      const d = await versionDetail(db, v);
      return { id: d.id, effectiveFrom: d.effectiveFrom, effectiveTo: d.effectiveTo, cancelled: d.cancelled, note: d.note, author: d.author, orders: d.orders, thresholds: d.thresholds };
    })),
  };
}

const summary = (t: { zoneCode: string; thresholdCents: number | null }[]) =>
  Object.fromEntries(t.map((x) => [x.zoneCode, x.thresholdCents === null ? "pas de franco" : formatEuros(x.thresholdCents)]));

/**
 * Nouvelle version : tout de suite si la date d'effet est aujourd'hui, sinon au début du jour choisi (heure de Paris).
 * Une seule version à venir à la fois : l'annuler avant d'en préparer une autre.
 */
export async function publishFrancoGrid(c: AdminCtx, body: FrancoGridBody): Promise<{ id: string }> {
  assertCrc(c.actor);
  const now = c.now ?? new Date();
  const today = parisYmd(now);
  if (body.effectiveFrom < today) throw new AppError(422, "DATE_PAST", "La date d'effet ne peut pas être dans le passé.");
  const from = body.effectiveFrom === today ? now : startOfParisDay(body.effectiveFrom);
  return c.db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE franco_grid_version IN EXCLUSIVE MODE`);
    const zones = await tx.select().from(deliveryZone);
    const byCode = new Map(zones.map((z) => [z.code, z]));
    const seenZones = new Set<string>();
    for (const t of body.thresholds) {
      if (!byCode.has(t.zoneCode)) throw new AppError(422, "ZONE_UNKNOWN", `Zone inconnue : ${t.zoneCode}.`);
      if (seenZones.has(t.zoneCode)) throw new AppError(422, "ZONE_TWICE", `La zone ${t.zoneCode} apparaît deux fois.`);
      seenZones.add(t.zoneCode);
    }
    const missing = zones.filter((z) => z.active && !seenZones.has(z.code)).map((z) => z.code);
    if (missing.length) throw new AppError(422, "ZONE_MISSING", `Seuil manquant pour : ${missing.join(", ")}.`);
    const seenPrefixes = new Set<string>();
    for (const r of body.rules) {
      if (!byCode.has(r.zoneCode)) throw new AppError(422, "ZONE_UNKNOWN", `Zone inconnue : ${r.zoneCode}.`);
      if (seenPrefixes.has(r.prefix)) throw new AppError(422, "PREFIX_TWICE", `« ${r.prefix} » est rattaché deux fois.`);
      seenPrefixes.add(r.prefix);
    }
    const [pending] = await tx
      .select({ id: francoGridVersion.id })
      .from(francoGridVersion)
      .where(and(gt(francoGridVersion.effectiveFrom, now), or(isNull(francoGridVersion.effectiveTo), gt(francoGridVersion.effectiveTo, francoGridVersion.effectiveFrom))));
    if (pending) throw new AppError(409, "UPCOMING_EXISTS", "Une grille à venir est déjà programmée : annulez-la avant d'en préparer une autre.");

    const [previous] = await tx.select().from(francoGridVersion).where(isNull(francoGridVersion.effectiveTo)).orderBy(desc(francoGridVersion.effectiveFrom)).limit(1);
    if (previous && previous.effectiveFrom.getTime() >= from.getTime()) throw new AppError(409, "DATE_TOO_EARLY", "La date d'effet doit suivre celle de la grille en vigueur.");
    if (previous) await tx.update(francoGridVersion).set({ effectiveTo: from }).where(eq(francoGridVersion.id, previous.id));
    const [v] = await tx.insert(francoGridVersion).values({ effectiveFrom: from, note: body.note, createdBy: c.actor.accountId, createdAt: now }).returning();
    await tx.insert(francoThreshold).values(body.thresholds.map((t) => ({ gridVersionId: v!.id, zoneId: byCode.get(t.zoneCode)!.id, thresholdCents: t.thresholdCents })));
    await tx.insert(postalZoneRule).values(body.rules.map((r) => ({ gridVersionId: v!.id, prefix: r.prefix, zoneId: byCode.get(r.zoneCode)!.id })));
    const before = previous ? summary((await versionDetail(tx, previous)).thresholds) : null;
    await audit(tx, {
      actorId: c.actor.accountId,
      actorRole: "crc",
      entityType: "franco_grid",
      entityId: v!.id,
      action: "franco_publish",
      before,
      after: { effectiveFrom: from.toISOString(), thresholds: summary(body.thresholds), rules: body.rules.length },
      reason: body.note,
      requestId: c.requestId ?? null,
    });
    return { id: v!.id };
  });
}

/** Annule une grille à venir (jamais une grille déjà appliquée) : la précédente redevient sans date de fin. */
export async function cancelUpcomingFranco(c: AdminCtx, id: string, reason: string): Promise<void> {
  assertCrc(c.actor);
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE franco_grid_version IN EXCLUSIVE MODE`);
    const [v] = await tx.select().from(francoGridVersion).where(eq(francoGridVersion.id, id));
    if (!v) throw new AppError(404, "NOT_FOUND", "Grille introuvable.");
    if (v.effectiveFrom.getTime() <= now.getTime() || (v.effectiveTo && v.effectiveTo.getTime() === v.effectiveFrom.getTime()))
      throw new AppError(409, "INVALID_STATE", "Seule une grille à venir peut être annulée.");
    // Grille vide (date de fin = date d'effet) : elle ne s'applique jamais, mais reste dans l'historique.
    await tx.update(francoGridVersion).set({ effectiveTo: v.effectiveFrom }).where(eq(francoGridVersion.id, id));
    await tx.update(francoGridVersion).set({ effectiveTo: v.effectiveTo }).where(and(eq(francoGridVersion.effectiveTo, v.effectiveFrom), sql`${francoGridVersion.id} <> ${id}`));
    await audit(tx, { actorId: c.actor.accountId, actorRole: "crc", entityType: "franco_grid", entityId: id, action: "franco_cancel", before: null, after: null, reason, requestId: c.requestId ?? null });
  });
}
