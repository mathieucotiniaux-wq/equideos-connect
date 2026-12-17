import { and, desc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { commune, deliveryZone, francoGridVersion, francoThreshold, postalZoneRule } from "../db/schema";
import type { Tx } from "../db/client";

export interface ZoneLookup {
  gridVersionId: string;
  zoneId: string;
  zoneCode: string;
  zoneLabel: string;
  /** null : pas de commande groupée possible (zone 4). */
  thresholdCents: number | null;
}

/** Département d'un code postal (Corse : 2A pour 200xx-201xx, 2B au-delà). */
export function departmentOf(postalCode: string): string {
  if (postalCode.startsWith("20")) return Number(postalCode.slice(2, 3)) <= 1 ? "2A" : "2B";
  if (postalCode.startsWith("97") || postalCode.startsWith("98")) return postalCode.slice(0, 3);
  return postalCode.slice(0, 2);
}

/** Zone et seuil de la grille en vigueur pour un code postal ; null si le code n'est couvert par aucune règle. */
export async function lookupZone(tx: Tx, postalCode: string, at: Date = new Date()): Promise<ZoneLookup | null> {
  const [grid] = await tx
    .select()
    .from(francoGridVersion)
    .where(and(lte(francoGridVersion.effectiveFrom, at), or(isNull(francoGridVersion.effectiveTo), gt(francoGridVersion.effectiveTo, at))))
    .orderBy(desc(francoGridVersion.effectiveFrom))
    .limit(1);
  if (!grid) return null;
  const rules = await tx
    .select({ prefix: postalZoneRule.prefix, zoneId: deliveryZone.id, code: deliveryZone.code, label: deliveryZone.label, active: deliveryZone.active })
    .from(postalZoneRule)
    .innerJoin(deliveryZone, eq(deliveryZone.id, postalZoneRule.zoneId))
    .where(and(eq(postalZoneRule.gridVersionId, grid.id), sql`${postalZoneRule.prefix} IN (${postalCode}, ${departmentOf(postalCode)})`));
  const rule = rules.find((r) => r.prefix === postalCode) ?? rules[0];
  if (!rule) return null;
  const [thr] = await tx
    .select()
    .from(francoThreshold)
    .where(and(eq(francoThreshold.gridVersionId, grid.id), eq(francoThreshold.zoneId, rule.zoneId)));
  return {
    gridVersionId: grid.id,
    zoneId: rule.zoneId,
    zoneCode: rule.code,
    zoneLabel: rule.label,
    thresholdCents: rule.active ? (thr?.thresholdCents ?? null) : null,
  };
}

/** Communes d'un code postal (plusieurs communes peuvent le partager). */
export async function communesByPostalCode(tx: Tx, postalCode: string) {
  return tx
    .select({ insee: commune.insee, name: commune.name, department: commune.department, lat: commune.lat, lon: commune.lon })
    .from(commune)
    .where(sql`${postalCode} = ANY(${commune.postalCodes})`)
    .orderBy(commune.name);
}

/** La commune choisie (si `insee` est donné, elle doit porter ce code postal), sinon la première du code postal. */
export async function findCommuneByPostalCode(tx: Tx, postalCode: string, insee?: string) {
  const list = await communesByPostalCode(tx, postalCode);
  if (insee) return list.find((c) => c.insee === insee) ?? null;
  return list[0] ?? null;
}
