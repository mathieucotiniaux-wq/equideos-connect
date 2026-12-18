/**
 * Lectures de Se dépanner : fiche, listes, carte. Jamais d'adresse : la commune et une distance arrondie.
 * Les répondants ne se voient pas entre eux ; seul l'initiateur voit les réponses.
 */
import { sql } from "drizzle-orm";
import {
  HELP_URGENT_HOURS,
  allowedHelpActions,
  type HelpCategory,
  type HelpCloseReason,
  type HelpKind,
  type HelpResponseStatus,
  type HelpStatus,
  type HelpUnit,
} from "@equideos/shared";
import type { Db } from "../../db/client";
import type { Actor } from "../actor";
import { roundDistanceKm } from "../group-orders/core";
import { trustCounters } from "../relays/core";
import { allHelpResponses, canViewHelp, helpContext, helpNotFound, loadHelp, loadHelpViewer, type HelpRow } from "./core";
import { helpCanWrite, helpUnreadByResponse } from "./conversation";
import { photoLinks, signedPhotoUrl } from "./photos";

/** Badge « urgent » : demande urgente publiée il y a moins de 48 h. */
const isUrgent = (h: { kind: HelpKind; urgent: boolean; status: HelpStatus }, publishedAt: Date | null, now: Date) =>
  h.kind === "request" && h.urgent && h.status === "open" && !!publishedAt && now.getTime() - publishedAt.getTime() < HELP_URGENT_HOURS * 3_600_000;

export async function getHelpView(db: Db, actor: Actor, id: string, now: Date = new Date()) {
  const help = await loadHelp(db, id);
  if (!help) throw helpNotFound();
  const v = await loadHelpViewer(db, help, actor);
  if (!canViewHelp(help, v, now)) throw helpNotFound();
  const [geo] = await db.execute<{ commune: string; department: string; distance_m: number | null; pseudo: string; professional: boolean }>(sql`
    SELECT c.name AS commune, c.department, ST_Distance(p.approx_point, i.approx_point) AS distance_m, ip.pseudo, ip.professional
    FROM interaction i JOIN commune c ON c.insee = i.commune_insee
    JOIN profile ip ON ip.account_id = i.initiator_id
    LEFT JOIN profile p ON p.account_id = ${actor.accountId}
    WHERE i.id = ${id}`);
  const all = await allHelpResponses(db, id);
  const retainedCount = all.filter((r) => r.status === "retained").length;
  const blocked = new Set(
    (
      await db.execute<{ id: string }>(sql`
        SELECT CASE WHEN blocker_id = ${actor.accountId} THEN blocked_id ELSE blocker_id END AS id FROM block
        WHERE blocker_id = ${actor.accountId} OR blocked_id = ${actor.accountId}`)
    ).map((b) => b.id),
  );
  const shown = v.isInitiator ? all.filter((r) => r.status !== "withdrawn" && !blocked.has(r.accountId)) : [];
  const counters = await trustCounters(db, [help.initiatorId, ...shown.map((r) => r.accountId)], now);
  const pseudos = new Map(
    shown.length
      ? (
          await db.execute<{ account_id: string; pseudo: string }>(sql`
            SELECT account_id, pseudo FROM profile WHERE account_id IN (${sql.join(shown.map((r) => sql`${r.accountId}::uuid`), sql`, `)})`)
        ).map((p) => [p.account_id, p.pseudo])
      : [],
  );
  const unread = v.isInitiator || v.my ? await helpUnreadByResponse(db, id, actor.accountId) : new Map<string, number>();
  return {
    id,
    service: "help" as const,
    kind: help.kind,
    status: help.status,
    closeReason: help.closeReason,
    closeNote: v.isInitiator ? help.closeNote : null,
    category: help.category,
    product: help.product,
    quantity: help.quantity,
    unit: help.unit,
    description: help.description,
    dlc: help.dlc,
    sealed: help.sealed,
    urgent: isUrgent(help, help.publishedAt, now),
    deadlineDay: help.deadlineDay,
    deadlineAt: help.deadlineAt.toISOString(),
    extended: help.extendedAt !== null,
    publishedAt: help.publishedAt?.toISOString() ?? null,
    commune: geo ? `${geo.commune} (${geo.department})` : "",
    distanceKm: geo?.distance_m == null ? null : roundDistanceKm(Number(geo.distance_m)),
    /** « Échange en cours » : au moins une réponse retenue, l'annonce reste ouverte. */
    exchangeInProgress: help.status === "open" && retainedCount > 0,
    /** Offre seulement ; effacées à la fermeture. */
    photos: help.kind === "offer" && help.status !== "closed" ? await photoLinks(db, id, now) : [],
    initiator: { pseudo: geo?.pseudo ?? "Membre", professional: geo?.professional ?? false, counters: counters.get(help.initiatorId)!, isMe: v.isInitiator },
    /** Pour l'initiateur : l'annonce attend une vérification du service client (mots à vérifier). */
    underReview: v.isInitiator && (help.status === "pending_review" || (!!help.reviewWords?.length && !help.reviewedAt)),
    me: v.my
      ? {
          responseId: v.my.participationId,
          status: v.my.status,
          message: v.my.message,
          quantity: v.my.quantity,
          conversation: { unread: unread.get(v.my.participationId) ?? 0, canWrite: helpCanWrite(help.status, help.closedAt, v.my, now) },
        }
      : null,
    responses: v.isInitiator
      ? shown.map((r) => ({
          id: r.participationId,
          pseudo: pseudos.get(r.accountId) ?? "Membre",
          counters: counters.get(r.accountId)!,
          status: r.status,
          message: r.message,
          quantity: r.quantity,
          createdAt: r.createdAt.toISOString(),
          conversation: { unread: unread.get(r.participationId) ?? 0, canWrite: helpCanWrite(help.status, help.closedAt, r, now) },
        }))
      : null,
    allowedActions: allowedHelpActions(helpContext(help, v, retainedCount)),
  };
}

export interface HelpSummary {
  id: string;
  service: "help";
  kind: HelpKind;
  status: HelpStatus;
  closeReason: HelpCloseReason | null;
  category: HelpCategory;
  product: string;
  quantity: number;
  unit: HelpUnit;
  commune: string;
  distanceKm: number | null;
  deadlineAt: string;
  dlc: string | null;
  urgent: boolean;
  exchangeInProgress: boolean;
  responseCount: number | null;
  photo: { url: string } | null;
  me: { isInitiator: boolean; response: HelpResponseStatus | null } | null;
}

type Row = {
  id: string;
  kind: HelpKind;
  status: HelpStatus;
  close_reason: HelpCloseReason | null;
  category: HelpCategory;
  product: string;
  quantity: number;
  unit: HelpUnit;
  urgent: boolean;
  dlc: string | null;
  commune: string;
  department: string;
  distance_m: number | null;
  deadline_at: Date;
  published_at: Date | null;
  initiator_id: string;
  retained: number;
  active: number;
  my_response: HelpResponseStatus | null;
  photo_id: string | null;
  lat: number;
  lon: number;
  commune_insee: string;
};

function toSummary(r: Row, me: string, now: Date): HelpSummary {
  const mine = r.initiator_id === me;
  return {
    id: r.id,
    service: "help",
    kind: r.kind,
    status: r.status,
    closeReason: r.close_reason,
    category: r.category,
    product: r.product,
    quantity: Number(r.quantity),
    unit: r.unit,
    commune: `${r.commune} (${r.department})`,
    distanceKm: r.distance_m === null ? null : roundDistanceKm(Number(r.distance_m)),
    deadlineAt: new Date(r.deadline_at).toISOString(),
    dlc: r.dlc,
    urgent: isUrgent({ kind: r.kind, urgent: r.urgent, status: r.status }, r.published_at ? new Date(r.published_at) : null, now),
    exchangeInProgress: r.status === "open" && Number(r.retained) > 0,
    responseCount: mine ? Number(r.active) : null,
    photo: r.photo_id ? { url: signedPhotoUrl(r.photo_id, now) } : null,
    me: mine || r.my_response ? { isInitiator: mine, response: r.my_response } : null,
  };
}

const baseSelect = (me: string) => sql`
  SELECT h.interaction_id AS id, h.kind, h.status, h.close_reason, h.category, h.product, h.quantity, h.unit, h.urgent,
         to_char(h.dlc, 'YYYY-MM-DD') AS dlc, c.name AS commune, c.department,
         ST_Distance(p.approx_point, i.approx_point) AS distance_m, i.deadline_at, i.published_at, i.initiator_id, i.lat, i.lon, i.commune_insee,
         (SELECT count(*)::int FROM participation pa JOIN help_response hr ON hr.participation_id = pa.id
            WHERE pa.interaction_id = i.id AND hr.status = 'retained') AS retained,
         (SELECT count(*)::int FROM participation pa JOIN help_response hr ON hr.participation_id = pa.id
            WHERE pa.interaction_id = i.id AND hr.status IN ('sent', 'retained')) AS active,
         (SELECT hr.status FROM participation pa JOIN help_response hr ON hr.participation_id = pa.id
            WHERE pa.interaction_id = i.id AND pa.account_id = ${me} ORDER BY pa.joined_at DESC, pa.id DESC LIMIT 1) AS my_response,
         (SELECT ph.id FROM help_photo ph WHERE ph.interaction_id = i.id AND ph.purged_at IS NULL AND h.status <> 'closed'
            ORDER BY ph.position LIMIT 1) AS photo_id
  FROM help_post h
  JOIN interaction i ON i.id = h.interaction_id
  JOIN commune c ON c.insee = i.commune_insee
  LEFT JOIN profile p ON p.account_id = ${me}`;

const notBlocked = (me: string) => sql`
  NOT EXISTS (SELECT 1 FROM block b WHERE (b.blocker_id = ${me} AND b.blocked_id = i.initiator_id)
                                      OR (b.blocker_id = i.initiator_id AND b.blocked_id = ${me}))`;
const onMap = (now: Date) => sql`h.status = 'open' AND i.deadline_at >= ${now.toISOString()}::timestamptz`;

export interface HelpFilters {
  kind?: HelpKind;
  category?: HelpCategory;
}
const filters = (f: HelpFilters) => sql`${f.kind ? sql`AND h.kind = ${f.kind}` : sql``} ${f.category ? sql`AND h.category = ${f.category}` : sql``}`;

/** Annonces ouvertes dans le rayon du membre : les urgentes d'abord, puis les plus récentes. */
export async function listHelpNearby(db: Db, actor: Actor, f: HelpFilters = {}, now: Date = new Date()): Promise<HelpSummary[]> {
  const rows = await db.execute<Row>(sql`${baseSelect(actor.accountId)}
    WHERE ${onMap(now)} AND ST_DWithin(i.approx_point, p.approx_point, p.radius_km * 1000) AND ${notBlocked(actor.accountId)} ${filters(f)}
    ORDER BY (h.kind = 'request' AND h.urgent) DESC, i.published_at DESC
    LIMIT 50`);
  return rows.map((r) => toSummary(r, actor.accountId, now));
}

/** Annonces du membre et celles auxquelles il a répondu. */
export async function listMyHelps(db: Db, actor: Actor, now: Date = new Date()): Promise<HelpSummary[]> {
  const rows = await db.execute<Row>(sql`${baseSelect(actor.accountId)}
    WHERE i.initiator_id = ${actor.accountId}
       OR EXISTS (SELECT 1 FROM participation pa WHERE pa.interaction_id = i.id AND pa.account_id = ${actor.accountId})
    ORDER BY CASE WHEN h.status = 'closed' THEN 1 ELSE 0 END, i.created_at DESC
    LIMIT 100`);
  return rows.map((r) => toSummary(r, actor.accountId, now));
}

/** Pour la carte : annonces ouvertes dans le cadre. */
export async function helpMapItems(db: Db, actor: Actor, bbox: [number, number, number, number], now: Date = new Date()) {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const rows = await db.execute<Row>(sql`${baseSelect(actor.accountId)}
    WHERE ${onMap(now)} AND i.lon BETWEEN ${minLon} AND ${maxLon} AND i.lat BETWEEN ${minLat} AND ${maxLat} AND ${notBlocked(actor.accountId)}
    ORDER BY i.published_at DESC
    LIMIT 500`);
  return rows.map((r) => ({ key: r.commune_insee, lat: Number(r.lat), lon: Number(r.lon), item: toSummary(r, actor.accountId, now) }));
}

export type HelpView = Awaited<ReturnType<typeof getHelpView>>;
export type { HelpRow };
