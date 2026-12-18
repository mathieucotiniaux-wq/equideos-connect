/**
 * Lectures d'Adopt my foal : fiche, listes, carte. Jamais d'adresse : la commune et une distance arrondie.
 * Les répondants ne se voient pas entre eux ; seul l'initiateur voit les réponses.
 */
import { sql } from "drizzle-orm";
import { FOAL_PROPOSAL_HOURS, allowedFoalActions, parisYmd, daysBetweenYmd, type FoalKind, type FoalResponseStatus, type FoalStatus, type FoalSize } from "@equideos/shared";
import type { Db } from "../../db/client";
import type { Actor } from "../actor";
import { roundDistanceKm } from "../group-orders/core";
import { trustCounters } from "../relays/core";
import { photoLinks, signedPhotoUrl } from "../photos";
import { allFoalResponses, canViewFoal, foalContext, foalNotFound, loadFoal, loadFoalViewer } from "./core";
import { foalCanWrite, foalUnreadByResponse } from "./conversation";

/** Âge en jours (orphelin) ou jours depuis la perte (poulinière). */
const daysSince = (ymd: string, now: Date) => daysBetweenYmd(ymd, parisYmd(now));
const proposalDeadline = (proposedAt: Date | null) => (proposedAt ? new Date(proposedAt.getTime() + FOAL_PROPOSAL_HOURS * 3_600_000).toISOString() : null);

export async function getFoalView(db: Db, actor: Actor, id: string, now: Date = new Date()) {
  const foal = await loadFoal(db, id);
  if (!foal) throw foalNotFound();
  const v = await loadFoalViewer(db, foal, actor);
  if (!canViewFoal(foal, v, now)) throw foalNotFound();
  const [geo] = await db.execute<{ commune: string; department: string; distance_m: number | null; pseudo: string; professional: boolean }>(sql`
    SELECT c.name AS commune, c.department, ST_Distance(p.approx_point, i.approx_point) AS distance_m, ip.pseudo, ip.professional
    FROM interaction i JOIN commune c ON c.insee = i.commune_insee
    JOIN profile ip ON ip.account_id = i.initiator_id
    LEFT JOIN profile p ON p.account_id = ${actor.accountId}
    WHERE i.id = ${id}`);
  const all = await allFoalResponses(db, id);
  const hasProposal = all.some((r) => r.status === "proposed");
  const blocked = new Set(
    (
      await db.execute<{ id: string }>(sql`
        SELECT CASE WHEN blocker_id = ${actor.accountId} THEN blocked_id ELSE blocker_id END AS id FROM block
        WHERE blocker_id = ${actor.accountId} OR blocked_id = ${actor.accountId}`)
    ).map((b) => b.id),
  );
  const shown = v.isInitiator ? all.filter((r) => r.status !== "withdrawn" && !blocked.has(r.accountId)) : [];
  const counters = await trustCounters(db, [foal.initiatorId, ...shown.map((r) => r.accountId)], now);
  const pseudos = new Map(
    shown.length
      ? (
          await db.execute<{ account_id: string; pseudo: string }>(sql`
            SELECT account_id, pseudo FROM profile WHERE account_id IN (${sql.join(shown.map((r) => sql`${r.accountId}::uuid`), sql`, `)})`)
        ).map((p) => [p.account_id, p.pseudo])
      : [],
  );
  const unread = v.isInitiator || v.my ? await foalUnreadByResponse(db, id, actor.accountId) : new Map<string, number>();
  return {
    id,
    service: "adopt_my_foal" as const,
    kind: foal.kind,
    status: foal.status,
    closeNote: v.isInitiator ? foal.closeNote : null,
    eventDate: foal.eventDate,
    days: daysSince(foal.eventDate, now),
    sex: foal.sex,
    size: foal.size as FoalSize,
    breed: foal.breed,
    colostrum: foal.colostrum,
    feeding: foal.feeding,
    vetFollowed: foal.vetFollowed,
    mareAge: foal.mareAge,
    lactating: foal.lactating,
    nursedBefore: foal.nursedBefore,
    vaccinated: foal.vaccinated,
    dewormed: foal.dewormed,
    travel: foal.travel,
    maxDistanceKm: foal.maxDistanceKm,
    description: foal.description,
    deadlineAt: foal.deadlineAt.toISOString(),
    publishedAt: foal.publishedAt?.toISOString() ?? null,
    matchedAt: foal.matchedAt?.toISOString() ?? null,
    commune: geo ? `${geo.commune} (${geo.department})` : "",
    distanceKm: geo?.distance_m == null ? null : roundDistanceKm(Number(geo.distance_m)),
    /** Effacées à la fermeture. */
    photos: foal.status === "open" ? await photoLinks(db, id, now) : [],
    initiator: { pseudo: geo?.pseudo ?? "Membre", professional: geo?.professional ?? false, counters: counters.get(foal.initiatorId)!, isMe: v.isInitiator },
    me: v.my
      ? {
          responseId: v.my.participationId,
          status: v.my.status,
          message: v.my.message,
          proposalDeadline: v.my.status === "proposed" ? proposalDeadline(v.my.proposedAt) : null,
          conversation: { unread: unread.get(v.my.participationId) ?? 0, canWrite: foalCanWrite(foal.status, v.my) },
        }
      : null,
    responses: v.isInitiator
      ? shown.map((r) => ({
          id: r.participationId,
          pseudo: pseudos.get(r.accountId) ?? "Membre",
          counters: counters.get(r.accountId)!,
          status: r.status,
          message: r.message,
          createdAt: r.createdAt.toISOString(),
          proposalDeadline: r.status === "proposed" ? proposalDeadline(r.proposedAt) : null,
          conversation: { unread: unread.get(r.participationId) ?? 0, canWrite: foalCanWrite(foal.status, r) },
        }))
      : null,
    allowedActions: allowedFoalActions(foalContext(foal, v, hasProposal, now)),
  };
}

export interface FoalSummary {
  id: string;
  service: "adopt_my_foal";
  kind: FoalKind;
  status: FoalStatus;
  size: FoalSize;
  sex: string | null;
  breed: string | null;
  days: number;
  commune: string;
  distanceKm: number | null;
  deadlineAt: string;
  hasProposal: boolean;
  responseCount: number | null;
  photo: { url: string } | null;
  me: { isInitiator: boolean; response: FoalResponseStatus | null } | null;
}

type Row = {
  id: string;
  kind: FoalKind;
  status: FoalStatus;
  size: FoalSize;
  sex: string | null;
  breed: string | null;
  event_date: string;
  commune: string;
  department: string;
  distance_m: number | null;
  deadline_at: Date;
  initiator_id: string;
  proposed: number;
  active: number;
  my_response: FoalResponseStatus | null;
  photo_id: string | null;
  lat: number;
  lon: number;
  commune_insee: string;
};

function toSummary(r: Row, me: string, now: Date): FoalSummary {
  const mine = r.initiator_id === me;
  return {
    id: r.id,
    service: "adopt_my_foal",
    kind: r.kind,
    status: r.status,
    size: r.size,
    sex: r.sex,
    breed: r.breed,
    days: daysSince(r.event_date, now),
    commune: `${r.commune} (${r.department})`,
    distanceKm: r.distance_m === null ? null : roundDistanceKm(Number(r.distance_m)),
    deadlineAt: new Date(r.deadline_at).toISOString(),
    hasProposal: r.status === "open" && Number(r.proposed) > 0,
    responseCount: mine ? Number(r.active) : null,
    photo: r.photo_id ? { url: signedPhotoUrl(r.photo_id, now) } : null,
    me: mine || r.my_response ? { isInitiator: mine, response: r.my_response } : null,
  };
}

const baseSelect = (me: string) => sql`
  SELECT f.interaction_id AS id, f.kind, f.status, f.size, f.sex, f.breed, to_char(f.event_date, 'YYYY-MM-DD') AS event_date,
         c.name AS commune, c.department,
         ST_Distance(p.approx_point, i.approx_point) AS distance_m, i.deadline_at, i.initiator_id, i.lat, i.lon, i.commune_insee,
         (SELECT count(*)::int FROM participation pa JOIN foal_response fr ON fr.participation_id = pa.id
            WHERE pa.interaction_id = i.id AND fr.status = 'proposed') AS proposed,
         (SELECT count(*)::int FROM participation pa JOIN foal_response fr ON fr.participation_id = pa.id
            WHERE pa.interaction_id = i.id AND fr.status IN ('sent', 'proposed', 'matched')) AS active,
         (SELECT fr.status FROM participation pa JOIN foal_response fr ON fr.participation_id = pa.id
            WHERE pa.interaction_id = i.id AND pa.account_id = ${me} ORDER BY pa.joined_at DESC, pa.id DESC LIMIT 1) AS my_response,
         (SELECT ph.id FROM help_photo ph WHERE ph.interaction_id = i.id AND ph.purged_at IS NULL AND f.status = 'open'
            ORDER BY ph.position LIMIT 1) AS photo_id
  FROM foal_post f
  JOIN interaction i ON i.id = f.interaction_id
  JOIN commune c ON c.insee = i.commune_insee
  LEFT JOIN profile p ON p.account_id = ${me}`;

const notBlocked = (me: string) => sql`
  NOT EXISTS (SELECT 1 FROM block b WHERE (b.blocker_id = ${me} AND b.blocked_id = i.initiator_id)
                                      OR (b.blocker_id = i.initiator_id AND b.blocked_id = ${me}))`;
const onMap = (now: Date) => sql`f.status = 'open' AND i.deadline_at >= ${now.toISOString()}::timestamptz`;

/**
 * Annonces publiées dans le rayon des alertes du service (200 km par défaut) : les orphelins d'abord, les plus
 * récents en tête. Le rayon est celui que le membre a choisi pour l'alerte « Poulain orphelin ».
 */
export async function listFoalNearby(db: Db, actor: Actor, f: { kind?: FoalKind } = {}, now: Date = new Date()): Promise<FoalSummary[]> {
  const rows = await db.execute<Row>(sql`${baseSelect(actor.accountId)}
    LEFT JOIN notification_preference np ON np.account_id = ${actor.accountId} AND np.service = 'adopt_my_foal' AND np.event = 'foal_orphan_nearby'
    WHERE ${onMap(now)} AND ST_DWithin(i.approx_point, p.approx_point, coalesce(np.radius_km, 200) * 1000) AND ${notBlocked(actor.accountId)}
      ${f.kind ? sql`AND f.kind = ${f.kind}` : sql``}
    ORDER BY (f.kind = 'orphan') DESC, i.published_at DESC
    LIMIT 50`);
  return rows.map((r) => toSummary(r, actor.accountId, now));
}

/** Annonces du membre et celles auxquelles il a répondu. */
export async function listMyFoals(db: Db, actor: Actor, now: Date = new Date()): Promise<FoalSummary[]> {
  const rows = await db.execute<Row>(sql`${baseSelect(actor.accountId)}
    WHERE i.initiator_id = ${actor.accountId}
       OR EXISTS (SELECT 1 FROM participation pa WHERE pa.interaction_id = i.id AND pa.account_id = ${actor.accountId})
    ORDER BY CASE WHEN f.status = 'open' THEN 0 ELSE 1 END, i.created_at DESC
    LIMIT 100`);
  return rows.map((r) => toSummary(r, actor.accountId, now));
}

/** Pour la carte : annonces publiées dans le cadre. */
export async function foalMapItems(db: Db, actor: Actor, bbox: [number, number, number, number], now: Date = new Date()) {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const rows = await db.execute<Row>(sql`${baseSelect(actor.accountId)}
    WHERE ${onMap(now)} AND i.lon BETWEEN ${minLon} AND ${maxLon} AND i.lat BETWEEN ${minLat} AND ${maxLat} AND ${notBlocked(actor.accountId)}
    ORDER BY i.published_at DESC
    LIMIT 500`);
  return rows.map((r) => ({ key: r.commune_insee, lat: Number(r.lat), lon: Number(r.lon), item: toSummary(r, actor.accountId, now) }));
}

export type FoalView = Awaited<ReturnType<typeof getFoalView>>;

/** Back-office : annonces publiées ou closes, avec photos et nombre de réponses. Aucun message privé. */
export async function listFoalForCrc(db: Db, state: "open" | "closed", now: Date = new Date()) {
  const rows = await db.execute<{
    id: string;
    kind: FoalKind;
    status: FoalStatus;
    description: string;
    breed: string | null;
    event_date: string;
    close_note: string | null;
    commune: string;
    department: string;
    pseudo: string;
    initiator_id: string;
    published_at: Date | null;
    closed_at: Date | null;
    deadline_at: Date;
    responses: number;
  }>(sql`
    SELECT f.interaction_id AS id, f.kind, f.status, f.description, f.breed, to_char(f.event_date, 'YYYY-MM-DD') AS event_date, f.close_note,
           c.name AS commune, c.department, pr.pseudo, i.initiator_id, i.published_at, i.closed_at, i.deadline_at,
           (SELECT count(*)::int FROM participation pa WHERE pa.interaction_id = i.id) AS responses
    FROM foal_post f JOIN interaction i ON i.id = f.interaction_id
    JOIN commune c ON c.insee = i.commune_insee JOIN profile pr ON pr.account_id = i.initiator_id
    WHERE ${state === "open" ? sql`f.status = 'open'` : sql`f.status <> 'open'`}
    ORDER BY coalesce(i.closed_at, i.published_at) DESC
    LIMIT 200`);
  const out = [];
  for (const r of rows)
    out.push({
      id: r.id,
      kind: r.kind,
      status: r.status,
      description: r.description,
      breed: r.breed,
      days: daysSince(r.event_date, now),
      closeNote: r.close_note,
      commune: `${r.commune} (${r.department})`,
      initiator: { id: r.initiator_id, pseudo: r.pseudo },
      publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null,
      closedAt: r.closed_at ? new Date(r.closed_at).toISOString() : null,
      deadlineAt: new Date(r.deadline_at).toISOString(),
      responses: Number(r.responses),
      photos: r.status === "open" ? await photoLinks(db, r.id, now) : [],
    });
  return out;
}
