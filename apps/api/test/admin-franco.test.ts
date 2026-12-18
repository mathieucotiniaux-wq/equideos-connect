/**
 * Grille de franco modifiable par le service client : versions datées, seuil figé des commandes existantes,
 * grille à venir annulable, contrôles de saisie, réservé au CRC.
 */
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { FrancoGridBody } from "@equideos/shared";
import { groupOrder } from "../src/db/schema";
import { cancelUpcomingFranco, francoOverview, publishFrancoGrid } from "../src/services/admin-franco";
import * as cmd from "../src/services/group-orders/commands";
import { lookupZone } from "../src/services/zones";
import { at, makeMember, setupDb, T0 } from "./helpers";

const { db } = setupDb();
const rules = [
  { prefix: "22", zoneCode: "Z1" },
  { prefix: "29", zoneCode: "Z1" },
  { prefix: "35", zoneCode: "Z1" },
  { prefix: "56", zoneCode: "Z1" },
  { prefix: "44", zoneCode: "Z2" },
  { prefix: "38", zoneCode: "Z3" },
  { prefix: "2A", zoneCode: "Z4" },
  { prefix: "22000", zoneCode: "Z2" },
];
const grid = (over: Partial<FrancoGridBody> = {}): FrancoGridBody => ({
  effectiveFrom: "2027-01-04",
  note: "Nouveaux tarifs transporteur 2027",
  thresholds: [
    { zoneCode: "Z1", thresholdCents: 30_000 },
    { zoneCode: "Z2", thresholdCents: 35_000 },
    { zoneCode: "Z3", thresholdCents: 50_000 },
    { zoneCode: "Z4", thresholdCents: null },
  ],
  rules,
  ...over,
});

describe("grille de franco", () => {
  it("une nouvelle grille s'applique aux nouvelles commandes, les anciennes gardent leur seuil", async () => {
    const lou = await makeMember(db, "Lou_22");
    const crc = await makeMember(db, "CRC", "22600", { crc: true });
    const before = await cmd.createDraft({ db, actor: lou.actor, now: T0 }, { postalCode: "22600", deadline: "2027-01-30", estimateCents: 10_000 });
    await publishFrancoGrid({ db, actor: crc.actor, now: T0 }, grid());
    const after = await cmd.createDraft({ db, actor: lou.actor, now: at(0.01) }, { postalCode: "22600", deadline: "2027-01-30", estimateCents: 10_000 });
    const th = async (id: string) => (await db.select().from(groupOrder).where(eq(groupOrder.interactionId, id)))[0]!.thresholdCents;
    expect([await th(before.id), await th(after.id)]).toEqual([35_000, 30_000]);
    // Code postal complet plus précis que le département.
    expect((await lookupZone(db, "22000", at(0.01)))?.zoneCode).toBe("Z2");
    const o = await francoOverview(db, at(0.01));
    expect(o.current?.note).toBe("Nouveaux tarifs transporteur 2027");
    expect(o.history).toHaveLength(2);
    expect(o.history[1]!.orders).toBe(1);
  });

  it("une grille à venir s'applique à sa date, une seule à la fois, et s'annule", async () => {
    const crc = await makeMember(db, "CRC", "22600", { crc: true });
    const c = { db, actor: crc.actor, now: T0 };
    const { id } = await publishFrancoGrid(c, grid({ effectiveFrom: "2027-02-01" }));
    await expect(publishFrancoGrid(c, grid({ effectiveFrom: "2027-03-01" }))).rejects.toMatchObject({ code: "UPCOMING_EXISTS" });
    expect((await lookupZone(db, "22600", T0))?.thresholdCents).toBe(35_000);
    expect((await lookupZone(db, "22600", new Date("2027-02-01T00:00:00+01:00")))?.thresholdCents).toBe(30_000);
    expect((await francoOverview(db, T0)).upcoming?.id).toBe(id);
    await cancelUpcomingFranco(c, id, "Tarifs repoussés au printemps");
    expect((await lookupZone(db, "22600", new Date("2027-02-02T00:00:00Z")))?.thresholdCents).toBe(35_000);
    const o = await francoOverview(db, T0);
    expect(o.upcoming).toBeNull();
    expect(o.history.find((h) => h.id === id)?.cancelled).toBe(true);
    await expect(cancelUpcomingFranco(c, id, "Encore une fois")).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("contrôle la saisie et reste réservée au service client", async () => {
    const lou = await makeMember(db, "Lou_22");
    const crc = await makeMember(db, "CRC", "22600", { crc: true });
    const c = { db, actor: crc.actor, now: T0 };
    await expect(publishFrancoGrid({ db, actor: lou.actor, now: T0 }, grid())).rejects.toMatchObject({ status: 403 });
    await expect(publishFrancoGrid(c, grid({ effectiveFrom: "2027-01-03" }))).rejects.toMatchObject({ code: "DATE_PAST" });
    await expect(publishFrancoGrid(c, grid({ thresholds: grid().thresholds.slice(0, 3) }))).rejects.toMatchObject({ code: "ZONE_MISSING" });
    await expect(publishFrancoGrid(c, grid({ rules: [...rules, { prefix: "22", zoneCode: "Z2" }] }))).rejects.toMatchObject({ code: "PREFIX_TWICE" });
    await expect(publishFrancoGrid(c, grid({ rules: [{ prefix: "22", zoneCode: "Z9" }] }))).rejects.toMatchObject({ code: "ZONE_UNKNOWN" });
  });
});
