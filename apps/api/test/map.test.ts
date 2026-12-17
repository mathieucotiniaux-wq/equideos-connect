/** Carte : un repère par commune, jamais plus précis, brouillons et membres bloqués exclus, cadre limité. */
import { describe, expect, it } from "vitest";
import { block } from "../src/db/schema";
import { buildApp } from "../src/app";
import * as cmd from "../src/services/group-orders/commands";
import { mapView } from "../src/services/group-orders/queries";
import { makeMember, setupDb, T0, type Member } from "./helpers";

const { db } = setupDb();
const c = (m: Member) => ({ db, actor: m.actor, now: T0 });
const BRITTANY: [number, number, number, number] = [-5.5, 47, -1, 49];

async function publish(m: Member, communeInsee: string) {
  const { id } = await cmd.createDraft(c(m), { postalCode: "22600", communeInsee, deadline: "2027-01-30", estimateCents: 9_000 });
  await cmd.publish(c(m), id);
  return id;
}

describe("carte", () => {
  it("regroupe les commandes d'une même commune sur le point de la commune", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    const a = await publish(lou, "22283");
    const b = await publish(claire, "22283");
    const d = await publish(claire, "22093");
    await cmd.createDraft(c(lou), { postalCode: "22600", deadline: "2027-01-30", estimateCents: 9_000 }); // brouillon : absent
    const viewer = await makeMember(db, "Voisin");
    const view = await mapView(db, viewer.actor, BRITTANY, T0);
    expect(view.center).not.toBeNull();
    expect(view.radiusKm).toBe(30);
    const caradec = view.groups.find((g) => g.key === "22283")!;
    expect(caradec.items.map((i) => i.id).sort()).toEqual([a, b].sort());
    expect(view.groups.find((g) => g.key === "22093")!.items.map((i) => i.id)).toEqual([d]);
    expect(view.groups.flatMap((g) => g.items)).toHaveLength(3);
  });

  it("n'affiche pas les commandes d'un membre bloqué", async () => {
    const lou = await makeMember(db, "Lou_22");
    const viewer = await makeMember(db, "Voisin");
    await publish(lou, "22283");
    await db.insert(block).values({ blockerId: lou.id, blockedId: viewer.id });
    expect((await mapView(db, viewer.actor, BRITTANY, T0)).groups).toHaveLength(0);
  });

  it("refuse un cadre inversé ou trop grand", async () => {
    const app = await buildApp({ db, logger: false, rateLimit: false });
    const m = await makeMember(db, "Lou_22");
    const token = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: m.email, password: "mot-de-passe-test" } })).json().token;
    const get = (bbox: string) => app.inject({ method: "GET", url: `/v1/map?bbox=${bbox}`, headers: { authorization: `Bearer ${token}` } });
    expect((await get("-1,47,-5,49")).statusCode).toBe(400);
    expect((await get("-30,30,10,60")).statusCode).toBe(400);
    expect((await get("-5.5,47,-1,49")).statusCode).toBe(200);
    await app.close();
  });
});
