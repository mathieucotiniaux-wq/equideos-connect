/**
 * Lectures de Trouver un relais : fiche, listes, carte. Jamais d'adresse : la commune et une distance arrondie.
 * Les candidats ne se voient pas entre eux ; seul l'initiateur voit les réponses.
 */
import { eq, sql } from "drizzle-orm";
import {
  RELAY_URGENT_HOURS,
  allowedRelayActions,
  type RelayExperience,
  type RelayResponseStatus,
  type RelayStatus,
  type RelayTask,
} from "@equideos/shared";
import { profile } from "../../db/schema";
import type { Db } from "../../db/client";
import { AppError } from "../../lib/errors";
import type { Actor } from "../actor";
import { roundDistanceKm } from "../group-orders/core";
import {
  activeSlots,
  allResponses,
  canViewRelay,
  loadRelay,
  loadRelayViewer,
  relayContext,
  trustCounters,
  type TrustCounters,
} from "./core";
import { privateCanWrite, unreadByResponse } from "./conversation";

const relayNotFound = () => new AppError(404, "NOT_FOUND", "Cette demande de relais n'existe pas ou n'est plus visible.");
const isUrgent = (firstSlotAt: Date, now: Date) => firstSlotAt.getTime() - now.getTime() < RELAY_URGENT_HOURS * 3_600_000 && firstSlotAt.getTime() > now.getTime();

export async function getRelayView(db: Db, actor: Actor, id: string, now: Date = new Date()) {
  const relay = await loadRelay(db, id);
  if (!relay) throw relayNotFound();
  const v = await loadRelayViewer(db, relay, actor);
  if (!canViewRelay(relay, v, now)) throw relayNotFound();
  const slots = await activeSlots(db, id);
  const [geo] = await db.execute<{ commune: string; department: string; distance_m: number | null; pseudo: string; professional: boolean }>(sql`
    SELECT c.name AS commune, c.department, ST_Distance(p.approx_point, i.approx_point) AS distance_m, ip.pseudo, ip.professional
    FROM interaction i JOIN commune c ON c.insee = i.commune_insee
    JOIN profile ip ON ip.account_id = i.initiator_id
    LEFT JOIN profile p ON p.account_id = ${actor.accountId}
    WHERE i.id = ${id}`);
  const responses = v.isInitiator ? (await allResponses(db, id)).filter((r) => r.status !== "withdrawn") : [];
  // Les réponses des membres bloqués (dans un sens ou dans l'autre) ne sont pas montrées.
  const blocked = new Set(
    (
      await db.execute<{ id: string }>(sql`
        SELECT CASE WHEN blocker_id = ${actor.accountId} THEN blocked_id ELSE blocker_id END AS id FROM block
        WHERE blocker_id = ${actor.accountId} OR blocked_id = ${actor.accountId}`)
    ).map((b) => b.id),
  );
  const shown = responses.filter((r) => !blocked.has(r.accountId));
  const counters = await trustCounters(db, [relay.initiatorId, ...shown.map((r) => r.accountId)], now);
  const pseudos = new Map(
    shown.length
      ? (
          await db.execute<{ account_id: string; pseudo: string }>(sql`
            SELECT account_id, pseudo FROM profile WHERE account_id IN (${sql.join(shown.map((r) => sql`${r.accountId}::uuid`), sql`, `)})`)
        ).map((p) => [p.account_id, p.pseudo])
      : [],
  );
  const unread = v.isInitiator || v.my ? await unreadByResponse(db, id, actor.accountId) : new Map<string, number>();
  const ctx = relayContext(relay, v, now);
  return {
    id,
    service: "relay" as const,
    status: relay.status,
    tasks: relay.tasks as RelayTask[],
    description: relay.description,
    horseCount: relay.horseCount,
    experience: relay.experience,
    constraints: relay.constraints,
    commune: geo ? `${geo.commune} (${geo.department})` : "",
    distanceKm: geo?.distance_m == null ? null : roundDistanceKm(Number(geo.distance_m)),
    slots: slots.map((s) => ({ id: s.id, startsAt: s.startsAt.toISOString(), endsAt: s.endsAt.toISOString() })),
    firstSlotAt: relay.firstSlotAt.toISOString(),
    endsAt: relay.deadlineAt.toISOString(),
    urgent: isUrgent(relay.firstSlotAt, now),
    publishedAt: relay.publishedAt?.toISOString() ?? null,
    initiator: { pseudo: geo?.pseudo ?? "Membre", professional: geo?.professional ?? false, counters: counters.get(relay.initiatorId)!, isMe: v.isInitiator },
    confirmDeadlineAt: relay.confirmDeadlineAt?.toISOString() ?? null,
    cancelReason: relay.cancelReason,
    doneAt: relay.doneAt?.toISOString() ?? null,
    contested: relay.contestedAt !== null,
    me: v.my
      ? {
          responseId: v.my.participationId,
          status: v.my.status,
          message: v.my.message,
          slotIds: v.my.slotIds,
          needsReview: v.my.needsReview,
          conversation: { unread: unread.get(v.my.participationId) ?? 0, canWrite: privateCanWrite(relay.status, relay.closedAt, v.my, now) },
        }
      : null,
    responses: v.isInitiator
      ? shown.map((r) => ({
          id: r.participationId,
          pseudo: pseudos.get(r.accountId) ?? "Membre",
          counters: counters.get(r.accountId)!,
          status: r.status,
          message: r.message,
          slotIds: r.slotIds,
          needsReview: r.needsReview,
          createdAt: r.createdAt.toISOString(),
          conversation: { unread: unread.get(r.participationId) ?? 0, canWrite: privateCanWrite(relay.status, relay.closedAt, r, now) },
        }))
      : null,
    allowedActions: allowedRelayActions(ctx),
  };
}

export interface RelaySummary {
  id: string;
  service: "relay";
  status: RelayStatus;
  tasks: RelayTask[];
  horseCount: number;
  experience: RelayExperience;
  commune: string;
  distanceKm: number | null;
  firstSlotAt: string;
  endsAt: string;
  slotCount: number;
  urgent: boolean;
  me: { isInitiator: boolean; response: RelayResponseStatus | null } | null;
}

type Row = {
  id: string;
  status: RelayStatus;
  tasks: string[] | string;
  horse_count: number;
  experience: RelayExperience;
  commune: string;
  department: string;
  distance_m: number | null;
  first_slot_at: Date;
  deadline_at: Date;
  slot_count: number;
  initiator_id: string;
  my_response: RelayResponseStatus | null;
  lat: number;
  lon: number;
  commune_insee: string;
};

const parseArray = (v: string[] | string): string[] => (Array.isArray(v) ? v : v.replace(/^\{|\}$/g, "").split(",").filter(Boolean));

function toSummary(r: Row, me: string, now: Date): RelaySummary {
  const first = new Date(r.first_slot_at);
  return {
    id: r.id,
    service: "relay",
    status: r.status,
    tasks: parseArray(r.tasks) as RelayTask[],
    horseCount: r.horse_count,
    experience: r.experience,
    commune: `${r.commune} (${r.department})`,
    distanceKm: r.distance_m === null ? null : roundDistanceKm(Number(r.distance_m)),
    firstSlotAt: first.toISOString(),
    endsAt: new Date(r.deadline_at).toISOString(),
    slotCount: Number(r.slot_count),
    urgent: isUrgent(first, now),
    me: r.initiator_id === me || r.my_response ? { isInitiator: r.initiator_id === me, response: r.my_response } : null,
  };
}

const baseSelect = (me: string) => sql`
  SELECT r.interaction_id AS id, r.status, r.tasks, r.horse_count, r.experience, c.name AS commune, c.department,
         ST_Distance(p.approx_point, i.approx_point) AS distance_m, r.first_slot_at, i.deadline_at,
         (SELECT count(*)::int FROM relay_slot s WHERE s.interaction_id = i.id AND s.removed_at IS NULL) AS slot_count,
         i.initiator_id, i.lat, i.lon, i.commune_insee,
         (SELECT rr.status FROM participation pa JOIN relay_response rr ON rr.participation_id = pa.id
            WHERE pa.interaction_id = i.id AND pa.account_id = ${me} ORDER BY pa.joined_at DESC, pa.id DESC LIMIT 1) AS my_response
  FROM relay_request r
  JOIN interaction i ON i.id = r.interaction_id
  JOIN commune c ON c.insee = i.commune_insee
  LEFT JOIN profile p ON p.account_id = ${me}`;

const notBlocked = (me: string) => sql`
  NOT EXISTS (SELECT 1 FROM block b WHERE (b.blocker_id = ${me} AND b.blocked_id = i.initiator_id)
                                      OR (b.blocker_id = i.initiator_id AND b.blocked_id = ${me}))`;
const onMap = (now: Date) => sql`r.status IN ('published', 'responses_received', 'selected') AND i.deadline_at >= ${now.toISOString()}::timestamptz`;

/** Demandes ouvertes dans le rayon du membre : les urgentes d'abord, puis par date du premier créneau. */
export async function listRelaysNearby(db: Db, actor: Actor, now: Date = new Date()): Promise<RelaySummary[]> {
  const rows = await db.execute<Row>(sql`${baseSelect(actor.accountId)}
    WHERE ${onMap(now)} AND ST_DWithin(i.approx_point, p.approx_point, p.radius_km * 1000) AND ${notBlocked(actor.accountId)}
    ORDER BY r.first_slot_at ASC
    LIMIT 50`);
  return rows.map((r) => toSummary(r, actor.accountId, now));
}

/** Demandes du membre et celles auxquelles il a répondu. */
export async function listMyRelays(db: Db, actor: Actor, now: Date = new Date()): Promise<RelaySummary[]> {
  const rows = await db.execute<Row>(sql`${baseSelect(actor.accountId)}
    WHERE i.initiator_id = ${actor.accountId}
       OR EXISTS (SELECT 1 FROM participation pa WHERE pa.interaction_id = i.id AND pa.account_id = ${actor.accountId})
    ORDER BY CASE WHEN r.status IN ('done', 'closed_undeclared', 'expired', 'cancelled') THEN 1 ELSE 0 END, r.first_slot_at DESC
    LIMIT 100`);
  return rows.map((r) => toSummary(r, actor.accountId, now));
}

/** Pour la carte : demandes ouvertes dans le cadre (une demande confirmée quitte la carte). */
export async function relayMapItems(db: Db, actor: Actor, bbox: [number, number, number, number], now: Date = new Date()) {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const rows = await db.execute<Row>(sql`${baseSelect(actor.accountId)}
    WHERE ${onMap(now)} AND i.lon BETWEEN ${minLon} AND ${maxLon} AND i.lat BETWEEN ${minLat} AND ${maxLat} AND ${notBlocked(actor.accountId)}
    ORDER BY r.first_slot_at
    LIMIT 500`);
  return rows.map((r) => ({ key: r.commune_insee, lat: Number(r.lat), lon: Number(r.lon), item: toSummary(r, actor.accountId, now) }));
}

/** Compteurs publics d'un membre (profil). */
export async function memberCounters(db: Db, accountId: string, now: Date = new Date()): Promise<TrustCounters> {
  const [p] = await db.select({ id: profile.accountId }).from(profile).where(eq(profile.accountId, accountId));
  if (!p) return { relaysDone: 0, helpsResolved: 0, lateCancellations: 0 };
  return (await trustCounters(db, [accountId], now)).get(accountId)!;
}
