import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  createGroupOrderBody,
  deadlineBody,
  editEstimateBody,
  extensionBody,
  joinBody,
  listScope,
  placedBody,
  postalCodeSchema,
  reasonBody,
  roleProposalBody,
  updateGroupOrderBody,
  voteBody,
  withdrawBody,
} from "@equideos/shared";
import type { Db } from "../db/client";
import { AppError } from "../lib/errors";
import { requireMember } from "../plugins/auth";
import { registerIdempotency } from "../plugins/idempotency";
import * as cmd from "../services/group-orders/commands";
import { getOrderView, listMine, listNearby, listSimilar, mapView, myAmountHistory } from "../services/group-orders/queries";
import { communesByPostalCode, lookupZone } from "../services/zones";
import { relayMapItems } from "../services/relays/queries";
import { helpMapItems } from "../services/help/queries";
import { foalMapItems } from "../services/foal/queries";

const idParam = z.object({ id: z.uuid() });
const tags = ["Commander ensemble"];

export const groupOrderRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  registerIdempotency(app, db);
  const ctx = (req: Parameters<typeof requireMember>[0]) => ({ db, actor: requireMember(req), requestId: req.id });

  /** Public (utile à l'inscription) : communes d'un code postal, sans aucune donnée de membre. */
  app.get(
    "/communes",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } }, schema: { tags: ["Compte"], querystring: z.object({ postal_code: postalCodeSchema }) } },
    async (req) => ({ items: (await communesByPostalCode(db, req.query.postal_code)).map((c) => ({ insee: c.insee, name: c.name, department: c.department })) }),
  );

  app.get("/zones/lookup", { schema: { tags, querystring: z.object({ postal_code: postalCodeSchema }) } }, async (req) => {
    requireMember(req);
    const zone = await lookupZone(db, req.query.postal_code);
    if (!zone) throw new AppError(404, "ZONE_UNKNOWN", "Ce code postal n'est couvert par aucune zone de livraison.");
    return { zone: zone.zoneCode, label: zone.zoneLabel, thresholdCents: zone.thresholdCents, groupOrderAllowed: zone.thresholdCents !== null };
  });

  app.get("/group-orders", { schema: { tags, querystring: z.object({ scope: listScope.default("nearby") }) } }, async (req) => {
    const actor = requireMember(req);
    return { items: req.query.scope === "mine" ? await listMine(db, actor) : await listNearby(db, actor) };
  });

  app.get("/group-orders/similar", { schema: { tags, querystring: z.object({ postal_code: postalCodeSchema }) } }, async (req) => ({
    items: await listSimilar(db, requireMember(req), req.query.postal_code),
  }));

  app.post("/group-orders", { schema: { tags, body: createGroupOrderBody } }, async (req, reply) => {
    const created = await cmd.createDraft(ctx(req), req.body);
    return reply.code(201).send(created);
  });

  app.get("/group-orders/:id", { schema: { tags, params: idParam } }, async (req) => getOrderView(db, requireMember(req), req.params.id));

  app.patch("/group-orders/:id", { schema: { tags, params: idParam, body: updateGroupOrderBody } }, async (req) => {
    await cmd.updateOrder(ctx(req), req.params.id, req.body);
    return getOrderView(db, requireMember(req), req.params.id);
  });

  const action = <B extends z.ZodType>(path: string, body: B | null, run: (c: cmd.Ctx, id: string, b: z.infer<B>) => Promise<unknown>) =>
    app.post(`/group-orders/:id/${path}`, { schema: { tags, params: idParam, ...(body ? { body } : {}) } }, async (req) => {
      const result = await run(ctx(req), req.params.id, req.body as z.infer<B>);
      const order = await getOrderView(db, requireMember(req), req.params.id);
      return { order, ...(result && typeof result === "object" ? { result } : {}) };
    });

  action("publish", null, (c, id) => cmd.publish(c, id));
  action("cancel", reasonBody, (c, id, b) => cmd.cancelOrder(c, id, b.reason));
  action("deadline", deadlineBody, (c, id, b) => cmd.advanceDeadline(c, id, b.deadline));
  action("deadline-extensions", extensionBody, (c, id, b) => cmd.proposeExtension(c, id, b.deadline, b.message));
  action("role-proposals", roleProposalBody, (c, id, b) => cmd.proposeRole(c, id, b.role, b.candidatePseudo));
  action("delivered", null, (c, id) => cmd.declareDelivered(c, id));
  action("terminate", null, (c, id) => cmd.terminate(c, id));
  action("participation", joinBody, (c, id, b) => cmd.join(c, id, b.estimateCents));
  action("participation/withdraw", withdrawBody, (c, id, b) => cmd.withdraw(c, id, b.confirmBelowThreshold));
  action("participation/placed", placedBody, (c, id, b) => cmd.declarePlaced(c, id, b.actualCents));
  action("participation/paid", null, (c, id) => cmd.declarePaid(c, id));
  action("participation/cancel", reasonBody, (c, id, b) => cmd.cancelMyOrder(c, id, b.reason));

  app.patch("/group-orders/:id/participation", { schema: { tags, params: idParam, body: editEstimateBody } }, async (req) => {
    await cmd.editEstimate(ctx(req), req.params.id, req.body.estimateCents, req.body.confirmBelowThreshold);
    return { order: await getOrderView(db, requireMember(req), req.params.id) };
  });

  app.get("/group-orders/:id/participation/history", { schema: { tags, params: idParam } }, async (req) => ({
    items: await myAmountHistory(db, requireMember(req), req.params.id),
  }));

  app.post("/deadline-extensions/:id/vote", { schema: { tags, params: idParam, body: voteBody } }, async (req) => cmd.voteExtension(ctx(req), req.params.id, req.body.accept));

  for (const [verb, run] of [
    ["accept", (c: cmd.Ctx, id: string) => cmd.answerRole(c, id, true)],
    ["decline", (c: cmd.Ctx, id: string) => cmd.answerRole(c, id, false)],
    ["revoke", (c: cmd.Ctx, id: string) => cmd.revokeRole(c, id)],
  ] as const) {
    app.post(`/role-proposals/:id/${verb}`, { schema: { tags, params: idParam } }, async (req) => {
      await run(ctx(req), req.params.id);
      return { ok: true };
    });
  }

  app.get(
    "/map",
    {
      schema: {
        tags: ["Carte"],
        querystring: z.object({ bbox: z.string().regex(/^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/, "minLon,minLat,maxLon,maxLat") }),
      },
    },
    async (req) => {
      const bbox = req.query.bbox.split(",").map(Number) as [number, number, number, number];
      const [minLon, minLat, maxLon, maxLat] = bbox;
      if (minLon >= maxLon || minLat >= maxLat || maxLon - minLon > 20 || maxLat - minLat > 15)
        throw new AppError(400, "BBOX_INVALID", "Zone de carte invalide ou trop grande.");
      const actor = requireMember(req);
      const base = await mapView(db, actor, bbox);
      // Trouver un relais et Se dépanner sur la même carte : un repère par commune, tous services confondus.
      const groups = new Map(base.groups.map((g) => [g.key, { ...g, items: [...g.items] as unknown[] }]));
      for (const r of [...(await relayMapItems(db, actor, bbox)), ...(await helpMapItems(db, actor, bbox)), ...(await foalMapItems(db, actor, bbox))]) {
        const g = groups.get(r.key) ?? { key: r.key, commune: r.item.commune, lat: r.lat, lon: r.lon, items: [] };
        g.items.push(r.item);
        groups.set(r.key, g);
      }
      return { ...base, groups: [...groups.values()] };
    },
  );
};
