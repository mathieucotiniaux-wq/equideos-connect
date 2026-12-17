/**
 * Lecture de Commander ensemble : fiche adaptée au rôle du demandeur, listes, carte, bloc « À faire ».
 * Règle absolue : aucun montant individuel d'un autre membre ne sort d'ici (sauf CRC, plus tard, avec motif).
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  FORCED_CLOSE_AFTER_DAYS,
  MAP_HIDE_AFTER_HOURS,
  REMINDER_AFTER_DAYS,
  allowedActions,
  parisYmd,
  type GroupOrderAction,
  type GroupOrderStatus,
  type ParticipationStatus,
} from "@equideos/shared";
import { commune, deliveryZone, participation, profile } from "../../db/schema";
import type { Db, Tx } from "../../db/client";
import { auditLog } from "../../db/schema";
import { notFound } from "../../lib/errors";
import type { Actor } from "../actor";
import { lookupZone } from "../zones";
import { conversationBadge } from "../conversations";
import { actionContext, canView, isInsider, loadOrder, loadViewer, roundDistanceKm, type OrderRow, type ViewerState } from "./core";

export interface OrderSummary {
  id: string;
  ecCode: string;
  status: GroupOrderStatus;
  commune: string;
  distanceKm: number | null;
  deadline: string;
  zone: string;
  thresholdCents: number;
  totals: { totalCents: number; placedCents: number; paidCents: number };
  participantCount: number;
  me: { status: ParticipationStatus; isInitiator: boolean; isReceiver: boolean } | null;
}

export interface OrderView extends OrderSummary {
  description: string | null;
  receiverLater: boolean;
  publishedAt: string | null;
  participants: { pseudo: string; roles: ("initiator" | "receiver")[]; status: ParticipationStatus; isMe: boolean }[] | null;
  me: (OrderSummary["me"] & { estimateCents: number; nextReminder: string | null }) | null;
  pendingExtension: { id: string; proposedDeadline: string; message: string | null; myVote: boolean | null } | null;
  pendingProposalForMe: { id: string; role: "receiver" | "initiator" } | null;
  progress: { placedCount: number; paidCount: number };
  allowedActions: GroupOrderAction[];
  /** Conversation de groupe : null si le demandeur n'en est pas membre. */
  conversation: { unread: number; canWrite: boolean } | null;
}

async function communeLabel(tx: Tx, insee: string): Promise<string> {
  const [c] = await tx.select({ name: commune.name, department: commune.department }).from(commune).where(eq(commune.insee, insee));
  return c ? `${c.name} (${c.department})` : "";
}

async function zoneCode(tx: Tx, zoneId: string): Promise<string> {
  const [z] = await tx.select({ code: deliveryZone.code }).from(deliveryZone).where(eq(deliveryZone.id, zoneId));
  return z?.code ?? "";
}

async function distanceKm(tx: Tx, accountId: string, interactionId: string): Promise<number | null> {
  const rows = await tx.execute<{ m: number | null }>(sql`
    SELECT ST_Distance(p.approx_point, i.approx_point) AS m
    FROM profile p, interaction i WHERE p.account_id = ${accountId} AND i.id = ${interactionId}`);
  const m = rows[0]?.m;
  return m === null || m === undefined ? null : roundDistanceKm(Number(m));
}

/** Prochain rappel du demandeur (écran « Déclarer mon avancement »). */
function nextReminder(order: OrderRow, status: ParticipationStatus, now: Date): string | null {
  if (status !== "interested" && status !== "placed") return null;
  if (!["franco_reached", "ordering", "seeking"].includes(order.status)) return null;
  for (const days of [REMINDER_AFTER_DAYS, FORCED_CLOSE_AFTER_DAYS]) {
    const at = new Date(order.deadlineAt.getTime() + days * 86_400_000);
    if (at.getTime() > now.getTime()) return parisYmd(at);
  }
  return null;
}

export async function getOrderView(db: Db, actor: Actor, id: string, now: Date = new Date()): Promise<OrderView> {
  const order = await loadOrder(db, id);
  if (!order) throw notFound();
  const viewer = await loadViewer(db, order, actor);
  if (!canView(order, viewer, now)) throw notFound();
  return buildView(db, order, viewer, now);
}

async function buildView(tx: Tx, order: OrderRow, v: ViewerState, now: Date): Promise<OrderView> {
  const insider = isInsider(order, v);
  const rows = await tx
    .select({ accountId: participation.accountId, status: participation.status, pseudo: profile.pseudo })
    .from(participation)
    .innerJoin(profile, eq(profile.accountId, participation.accountId))
    .where(and(eq(participation.interactionId, order.interactionId), inArray(participation.status, ["interested", "placed", "paid", "undeclared"])))
    .orderBy(asc(participation.joinedAt));
  const isMeInit = order.initiatorId === v.actor.accountId;
  const meStatus = v.my?.status ?? null;
  return {
    id: order.interactionId,
    ecCode: order.ecCode,
    status: order.status,
    commune: await communeLabel(tx, order.communeInsee),
    distanceKm: await distanceKm(tx, v.actor.accountId, order.interactionId),
    deadline: parisYmd(order.deadlineAt),
    zone: await zoneCode(tx, order.zoneId),
    thresholdCents: order.thresholdCents,
    totals: { totalCents: order.totalCents, placedCents: order.placedCents, paidCents: order.paidCents },
    participantCount: order.participantCount,
    description: order.description,
    receiverLater: order.receiverLater,
    publishedAt: order.publishedAt ? order.publishedAt.toISOString() : null,
    participants: insider
      ? rows.map((r) => ({
          pseudo: r.pseudo,
          roles: [
            ...(r.accountId === order.initiatorId ? (["initiator"] as const) : []),
            ...(r.accountId === order.receiverId ? (["receiver"] as const) : []),
          ],
          status: r.status,
          isMe: r.accountId === v.actor.accountId,
        }))
      : null,
    me:
      v.my && meStatus
        ? {
            status: meStatus,
            isInitiator: isMeInit,
            isReceiver: order.receiverId === v.actor.accountId,
            estimateCents: v.my.estimateCents,
            nextReminder: nextReminder(order, meStatus, now),
          }
        : null,
    pendingExtension:
      insider && v.pendingExtension
        ? {
            id: v.pendingExtension.id,
            proposedDeadline: parisYmd(v.pendingExtension.proposedDeadlineAt),
            message: v.pendingExtension.message,
            myVote: v.myVote,
          }
        : null,
    pendingProposalForMe: v.pendingProposalForMe ? { id: v.pendingProposalForMe.id, role: v.pendingProposalForMe.role } : null,
    progress: {
      placedCount: rows.filter((r) => r.status === "placed" || r.status === "paid").length,
      paidCount: rows.filter((r) => r.status === "paid").length,
    },
    allowedActions: allowedActions(actionContext(order, v, now)),
    conversation: await conversationBadge(tx, order, v.actor.accountId),
  };
}

/* ───────────── Listes ───────────── */

type ListRow = {
  id: string;
  ec_code: string;
  status: GroupOrderStatus;
  commune: string;
  department: string;
  distance_m: number | null;
  deadline_at: Date;
  zone: string;
  threshold_cents: number;
  total_cents: number;
  placed_cents: number;
  paid_cents: number;
  participant_count: number;
  my_status: ParticipationStatus | null;
  initiator_id: string;
  receiver_id: string;
};

function toSummary(r: ListRow, accountId: string): OrderSummary {
  return {
    id: r.id,
    ecCode: r.ec_code,
    status: r.status,
    commune: `${r.commune} (${r.department})`,
    distanceKm: r.distance_m === null ? null : roundDistanceKm(Number(r.distance_m)),
    deadline: parisYmd(new Date(r.deadline_at)),
    zone: r.zone,
    thresholdCents: r.threshold_cents,
    totals: { totalCents: r.total_cents, placedCents: r.placed_cents, paidCents: r.paid_cents },
    participantCount: r.participant_count,
    me: r.my_status ? { status: r.my_status, isInitiator: r.initiator_id === accountId, isReceiver: r.receiver_id === accountId } : null,
  };
}

const baseSelect = (accountId: string) => sql`
  SELECT go.interaction_id AS id, go.ec_code, go.status, c.name AS commune, c.department,
         ST_Distance(p.approx_point, i.approx_point) AS distance_m, i.deadline_at, z.code AS zone,
         go.threshold_cents, go.total_cents, go.placed_cents, go.paid_cents, go.participant_count,
         (SELECT pa.status FROM participation pa WHERE pa.interaction_id = i.id AND pa.account_id = ${accountId}
            ORDER BY pa.joined_at DESC, pa.id DESC LIMIT 1) AS my_status,
         i.initiator_id, go.receiver_id, i.lat, i.lon, i.commune_insee
  FROM group_order go
  JOIN interaction i ON i.id = go.interaction_id
  JOIN commune c ON c.insee = i.commune_insee
  JOIN delivery_zone z ON z.id = go.zone_id
  LEFT JOIN profile p ON p.account_id = ${accountId}`;

const notBlocked = (accountId: string) => sql`
  NOT EXISTS (SELECT 1 FROM block b WHERE (b.blocker_id = ${accountId} AND b.blocked_id = i.initiator_id)
                                      OR (b.blocker_id = i.initiator_id AND b.blocked_id = ${accountId}))`;

/** Commandes ouvertes dans le rayon du membre, triées par distance. */
export async function listNearby(db: Db, actor: Actor, now: Date = new Date(), zoneId?: string): Promise<OrderSummary[]> {
  const rows = await db.execute<ListRow>(sql`${baseSelect(actor.accountId)}
    WHERE go.status IN ('seeking', 'franco_reached') AND i.deadline_at >= ${now.toISOString()}::timestamptz
      AND ST_DWithin(i.approx_point, p.approx_point, p.radius_km * 1000)
      AND ${notBlocked(actor.accountId)}
      ${zoneId ? sql`AND go.zone_id = ${zoneId}` : sql``}
    ORDER BY distance_m ASC, i.deadline_at ASC
    LIMIT 50`);
  return rows.map((r) => toSummary(r, actor.accountId));
}

/** Anti-doublon : commandes ouvertes de la même zone que ce code postal, dans le rayon du membre. */
export async function listSimilar(db: Db, actor: Actor, postalCode: string, now: Date = new Date()): Promise<OrderSummary[]> {
  const zone = await lookupZone(db, postalCode, now);
  if (!zone) return [];
  return listNearby(db, actor, now, zone.zoneId);
}

/** Commandes où le membre est ou a été participant, brouillons compris. */
export async function listMine(db: Db, actor: Actor): Promise<OrderSummary[]> {
  const rows = await db.execute<ListRow>(sql`${baseSelect(actor.accountId)}
    WHERE i.initiator_id = ${actor.accountId}
       OR EXISTS (SELECT 1 FROM participation pa WHERE pa.interaction_id = i.id AND pa.account_id = ${actor.accountId})
    ORDER BY CASE WHEN go.status IN ('terminated', 'expired', 'cancelled') THEN 1 ELSE 0 END, i.deadline_at ASC
    LIMIT 100`);
  return rows.map((r) => toSummary(r, actor.accountId));
}

/** Points de la carte : commune de livraison seulement, jamais d'adresse. */
export interface MapGroup {
  /** Code INSEE de la commune : un repère par commune, jamais de position plus précise. */
  key: string;
  commune: string;
  lat: number;
  lon: number;
  items: (OrderSummary & { service: "group_order" })[];
}

/**
 * Carte : commandes visibles dans le cadre, regroupées par commune (même point pour toutes les commandes d'une commune).
 * Renvoie aussi le centre approximatif du membre (sa commune) et son rayon, pour cadrer la carte au premier affichage.
 */
export async function mapView(db: Db, actor: Actor, bbox: [number, number, number, number], now: Date = new Date()) {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const hideBefore = new Date(now.getTime() - MAP_HIDE_AFTER_HOURS * 3600_000);
  const rows = await db.execute<ListRow & { lat: number; lon: number; commune_insee: string }>(sql`${baseSelect(actor.accountId)}
    WHERE go.status IN ('seeking', 'franco_reached', 'ordering', 'expired') AND i.deadline_at >= ${hideBefore.toISOString()}::timestamptz
      AND i.lon BETWEEN ${minLon} AND ${maxLon} AND i.lat BETWEEN ${minLat} AND ${maxLat}
      AND ${notBlocked(actor.accountId)}
    ORDER BY i.deadline_at
    LIMIT 500`);
  const groups = new Map<string, MapGroup>();
  for (const r of rows) {
    const key = r.commune_insee;
    const g = groups.get(key) ?? { key, commune: `${r.commune} (${r.department})`, lat: Number(r.lat), lon: Number(r.lon), items: [] };
    g.items.push({ service: "group_order", ...toSummary(r, actor.accountId) });
    groups.set(key, g);
  }
  const [me] = await db.select({ lat: profile.lat, lon: profile.lon, radiusKm: profile.radiusKm }).from(profile).where(eq(profile.accountId, actor.accountId));
  return {
    center: me ? { lat: me.lat, lon: me.lon } : null,
    radiusKm: me?.radiusKm ?? 30,
    groups: [...groups.values()],
    truncated: rows.length === 500,
  };
}

/* ───────────── Accueil et activité ───────────── */

export interface TodoItem {
  kind: "declare_placed" | "declare_paid" | "vote_extension" | "answer_role" | "declare_delivered";
  orderId: string;
  ecCode: string;
  commune: string;
}

export async function todo(db: Db, actor: Actor, now: Date = new Date()): Promise<TodoItem[]> {
  const items: TodoItem[] = [];
  for (const o of await listMine(db, actor)) {
    const view = await getOrderView(db, actor, o.id, now).catch(() => null);
    if (!view) continue;
    const base = { orderId: o.id, ecCode: o.ecCode, commune: o.commune };
    const a = view.allowedActions;
    if (a.includes("answer_role_proposal")) items.push({ kind: "answer_role", ...base });
    if (a.includes("vote_extension")) items.push({ kind: "vote_extension", ...base });
    if (a.includes("declare_delivered")) items.push({ kind: "declare_delivered", ...base });
    if (a.includes("declare_paid")) items.push({ kind: "declare_paid", ...base });
    else if (a.includes("declare_placed") && (view.status === "franco_reached" || view.status === "ordering")) items.push({ kind: "declare_placed", ...base });
  }
  return items;
}

/** Historique des montants du demandeur seulement (lu dans le journal). */
export async function myAmountHistory(db: Db, actor: Actor, id: string, now: Date = new Date()) {
  await getOrderView(db, actor, id, now); // vérifie la visibilité
  const rows = await db
    .select({ at: auditLog.at, action: auditLog.action, before: auditLog.before, after: auditLog.after })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "group_order"),
        eq(auditLog.entityId, id),
        eq(auditLog.actorId, actor.accountId),
        inArray(auditLog.action, ["create_draft", "join", "edit_estimate", "declare_placed", "withdraw", "update"]),
      ),
    )
    .orderBy(asc(auditLog.at));
  const amount = (x: unknown) => (x && typeof x === "object" && "estimateCents" in x ? (x as { estimateCents?: number }).estimateCents ?? null : null);
  return rows
    .map((r) => ({ at: r.at.toISOString(), action: r.action, beforeCents: amount(r.before), afterCents: amount(r.after) }))
    .filter((r) => r.beforeCents !== null || r.afterCents !== null);
}

