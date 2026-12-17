import { sql } from "drizzle-orm";
import { commune, deliveryZone, francoGridVersion, francoThreshold, postalZoneRule } from "./schema";
import type { Db } from "./client";
import { DEMO_COMMUNES, DEMO_ZONE_RULES, ZONES } from "./reference-data";

/** Installe les zones, une grille de franco et les communes de démonstration (idempotent). */
export async function seedReference(db: Db, effectiveFrom = new Date("2026-01-01T00:00:00Z")) {
  await db.transaction(async (tx) => {
    await tx
      .insert(commune)
      .values(DEMO_COMMUNES.map((c) => ({ ...c, postalCodes: [...c.postalCodes] })))
      .onConflictDoNothing();
    const zoneIds: Record<string, string> = {};
    for (const z of ZONES) {
      const [row] = await tx
        .insert(deliveryZone)
        .values({ code: z.code, label: z.label })
        .onConflictDoUpdate({ target: deliveryZone.code, set: { label: z.label } })
        .returning({ id: deliveryZone.id });
      zoneIds[z.code] = row!.id;
    }
    const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(francoGridVersion)) as [{ n: number }];
    if (n > 0) return;
    const [grid] = await tx.insert(francoGridVersion).values({ effectiveFrom, note: "Grille publique equideos.fr (démonstration)" }).returning({ id: francoGridVersion.id });
    await tx.insert(francoThreshold).values(ZONES.map((z) => ({ gridVersionId: grid!.id, zoneId: zoneIds[z.code]!, thresholdCents: z.thresholdCents })));
    await tx
      .insert(postalZoneRule)
      .values(Object.entries(DEMO_ZONE_RULES).map(([prefix, code]) => ({ gridVersionId: grid!.id, prefix, zoneId: zoneIds[code]! })));
  });
}
