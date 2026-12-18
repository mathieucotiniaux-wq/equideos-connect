/**
 * Cœur de Trouver un relais : chargement verrouillé, réponse du demandeur, contexte pour la machine à états,
 * visibilité, créneaux et compteurs de confiance. Toute action passe par ici, dans une transaction.
 */
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import {
  RELAY_ACTIVE_RESPONSES,
  RELAY_CONTEST_DAYS,
  RELAY_COUNTERS_MONTHS,
  RELAY_FIRST_SLOT_MIN_HOURS,
  RELAY_LATE_CANCEL_HOURS,
  RELAY_OPEN_STATUSES,
  RELAY_SPAN_DAYS,
  parisDateTime,
  relayDenyReason,
  type RelayAction,
  type RelayActionContext,
  type RelayResponseStatus,
  type RelaySlotInput,
  type RelayStatus,
} from "@equideos/shared";
import { interaction, participation, relayRequest, relayResponse, relaySlot } from "../../db/schema";
import type { Tx } from "../../db/client";
import { AppError } from "../../lib/errors";
import { actorRole, type Actor } from "../actor";
import { audit } from "../audit";
import { isBlockedBetween } from "../group-orders/core";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type RelayRow = typeof relayRequest.$inferSelect & {
  initiatorId: string;
  deadlineAt: Date;
  publishedAt: Date | null;
  closedAt: Date | null;
  communeInsee: string;
  lat: number;
  lon: number;
  createdAt: Date;
};

async function selectRelay(tx: Tx, id: string, lock: boolean): Promise<RelayRow | null> {
  const q = tx
    .select({
      r: relayRequest,
      initiatorId: interaction.initiatorId,
      deadlineAt: interaction.deadlineAt,
      publishedAt: interaction.publishedAt,
      closedAt: interaction.closedAt,
      communeInsee: interaction.communeInsee,
      lat: interaction.lat,
      lon: interaction.lon,
      createdAt: interaction.createdAt,
    })
    .from(relayRequest)
    .innerJoin(interaction, eq(interaction.id, relayRequest.interactionId))
    .where(eq(relayRequest.interactionId, id));
  const rows = lock ? await q.for("update", { of: relayRequest }) : await q;
  const row = rows[0];
  if (!row) return null;
  const { r, ...rest } = row;
  return { ...r, ...rest };
}

export const loadRelay = (tx: Tx, id: string) => selectRelay(tx, id, false);
export const loadRelayForUpdate = (tx: Tx, id: string) => selectRelay(tx, id, true);

export interface ResponseRow {
  participationId: string;
  accountId: string;
  status: RelayResponseStatus;
  message: string;
  slotIds: string[] | null;
  needsReview: boolean;
  createdAt: Date;
  updatedAt: Date;
  endReason: string | null;
}

const responseColumns = {
  participationId: relayResponse.participationId,
  accountId: participation.accountId,
  status: relayResponse.status,
  message: relayResponse.message,
  slotIds: relayResponse.slotIds,
  needsReview: relayResponse.needsReview,
  createdAt: participation.joinedAt,
  updatedAt: relayResponse.updatedAt,
  endReason: relayResponse.endReason,
};

/** Réponse la plus récente du membre à cette demande, ou null. */
export async function myResponse(tx: Tx, relayId: string, accountId: string): Promise<ResponseRow | null> {
  const [r] = await tx
    .select(responseColumns)
    .from(relayResponse)
    .innerJoin(participation, eq(participation.id, relayResponse.participationId))
    .where(and(eq(participation.interactionId, relayId), eq(participation.accountId, accountId)))
    .orderBy(desc(participation.joinedAt), desc(participation.id))
    .limit(1);
  return r ?? null;
}

export async function responseById(tx: Tx, relayId: string, participationId: string): Promise<ResponseRow | null> {
  const [r] = await tx
    .select(responseColumns)
    .from(relayResponse)
    .innerJoin(participation, eq(participation.id, relayResponse.participationId))
    .where(and(eq(participation.interactionId, relayId), eq(relayResponse.participationId, participationId)));
  return r ?? null;
}

export async function allResponses(tx: Tx, relayId: string): Promise<ResponseRow[]> {
  return tx
    .select(responseColumns)
    .from(relayResponse)
    .innerJoin(participation, eq(participation.id, relayResponse.participationId))
    .where(eq(participation.interactionId, relayId))
    .orderBy(asc(participation.joinedAt));
}

export async function activeResponses(tx: Tx, relayId: string): Promise<ResponseRow[]> {
  return (await allResponses(tx, relayId)).filter((r) => RELAY_ACTIVE_RESPONSES.includes(r.status));
}

export async function activeSlots(tx: Tx, relayId: string) {
  return tx
    .select({ id: relaySlot.id, startsAt: relaySlot.startsAt, endsAt: relaySlot.endsAt })
    .from(relaySlot)
    .where(and(eq(relaySlot.interactionId, relayId), isNull(relaySlot.removedAt)))
    .orderBy(asc(relaySlot.startsAt));
}

export interface RelayViewer {
  actor: Actor;
  isInitiator: boolean;
  my: ResponseRow | null;
  blocked: boolean;
}

export async function loadRelayViewer(tx: Tx, relay: RelayRow, actor: Actor): Promise<RelayViewer> {
  return {
    actor,
    isInitiator: relay.initiatorId === actor.accountId,
    my: await myResponse(tx, relay.interactionId, actor.accountId),
    blocked: await isBlockedBetween(tx, actor.accountId, relay.initiatorId),
  };
}

export function relayContext(relay: RelayRow, v: RelayViewer, now: Date): RelayActionContext {
  return {
    status: relay.status,
    isInitiator: v.isInitiator,
    myResponse: v.my?.status ?? null,
    started: now.getTime() >= relay.firstSlotAt.getTime(),
    ended: now.getTime() > relay.deadlineAt.getTime(),
    contestOpen:
      relay.status === "done" && relay.contestedAt === null && relay.doneAt !== null && now.getTime() < relay.doneAt.getTime() + RELAY_CONTEST_DAYS * DAY,
  };
}

const DENY_MESSAGES: Record<string, string> = {
  NOT_ALLOWED_FOR_ROLE: "Cette action n'est pas possible pour vous sur cette demande.",
  INVALID_STATE: "Cette action n'est plus possible : la demande a changé d'état.",
  NOT_STARTED: "Possible seulement à partir du début du premier créneau.",
  ENDED: "Le dernier créneau est passé.",
  RESPONSE_STATE: "Cette action n'est pas possible avec votre réponse actuelle.",
};

export function assertRelayCan(action: RelayAction, ctx: RelayActionContext) {
  const r = relayDenyReason(action, ctx);
  if (r) throw new AppError(409, r, DENY_MESSAGES[r] ?? "Action impossible.");
}

/** Sur la carte et dans la recherche : demande ouverte, dernier créneau pas encore passé. */
export const isOnMap = (relay: RelayRow, now: Date) => RELAY_OPEN_STATUSES.includes(relay.status) && relay.deadlineAt.getTime() >= now.getTime();

/** L'initiateur et les candidats voient toujours la demande ; les autres seulement tant qu'elle est sur la carte. */
export function canViewRelay(relay: RelayRow, v: RelayViewer, now: Date): boolean {
  if (v.isInitiator) return true;
  if (v.blocked) return false;
  if (v.my) return true;
  return isOnMap(relay, now);
}

/** Convertit et vérifie les créneaux saisis (heure de Paris). */
export function parseSlots(input: RelaySlotInput[], now: Date): { startsAt: Date; endsAt: Date }[] {
  const slots = input
    .map((s) => ({ startsAt: parisDateTime(s.date, s.start), endsAt: parisDateTime(s.date, s.end) }))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  if (slots.some((s) => s.endsAt.getTime() <= s.startsAt.getTime()))
    throw new AppError(422, "SLOT_ORDER", "L'heure de fin doit suivre l'heure de début (un créneau ne passe pas minuit : faites-en deux).");
  const first = slots[0]!;
  if (first.startsAt.getTime() < now.getTime() + RELAY_FIRST_SLOT_MIN_HOURS * HOUR)
    throw new AppError(422, "SLOT_TOO_SOON", `Le premier créneau doit commencer au moins ${RELAY_FIRST_SLOT_MIN_HOURS} h après la publication.`);
  for (let i = 1; i < slots.length; i++) {
    if (slots[i]!.startsAt.getTime() < slots[i - 1]!.endsAt.getTime())
      throw new AppError(422, "SLOT_OVERLAP", "Deux créneaux se chevauchent.");
  }
  if (slots[slots.length - 1]!.startsAt.getTime() > first.startsAt.getTime() + RELAY_SPAN_DAYS * DAY)
    throw new AppError(422, "SLOT_SPAN", `Tous les créneaux doivent tenir dans les ${RELAY_SPAN_DAYS} jours qui suivent le premier.`);
  return slots;
}

/** Après une réponse en plus ou en moins : Publiée ⇄ Réponses reçues. */
export async function syncOpenStatus(tx: Tx, relay: RelayRow): Promise<RelayStatus> {
  if (relay.status !== "published" && relay.status !== "responses_received") return relay.status;
  const n = (await activeResponses(tx, relay.interactionId)).length;
  const next: RelayStatus = n > 0 ? "responses_received" : "published";
  if (next !== relay.status) {
    await tx.update(relayRequest).set({ status: next }).where(eq(relayRequest.interactionId, relay.interactionId));
    relay.status = next;
  }
  return next;
}

/** Annulation « de dernière minute » : moins de 24 h avant le début du premier créneau (ou après). */
export const isLate = (relay: RelayRow, now: Date) => now.getTime() > relay.firstSlotAt.getTime() - RELAY_LATE_CANCEL_HOURS * HOUR;

export interface Ctx {
  db: import("../../db/client").Db;
  actor: Actor;
  now?: Date;
  requestId?: string;
}

export const relayAudit = (tx: Tx, c: Ctx | null, relayId: string, action: string, before: unknown, after: unknown, reason?: string | null) =>
  audit(tx, {
    actorId: c ? c.actor.accountId : null,
    actorRole: c ? actorRole(c.actor) : "system",
    entityType: "relay_request",
    entityId: relayId,
    action,
    before,
    after,
    reason: reason ?? null,
    requestId: c?.requestId ?? null,
  });

/** Met fin à une réponse (et à la participation du socle). */
export async function endResponse(tx: Tx, participationId: string, status: RelayResponseStatus, reason: string, now: Date) {
  await tx.update(relayResponse).set({ status, endedAt: now, endReason: reason, updatedAt: now }).where(eq(relayResponse.participationId, participationId));
  await tx
    .update(participation)
    .set({ status: status === "withdrawn" ? "withdrawn" : "cancelled", endedAt: now, endReason: reason })
    .where(eq(participation.id, participationId));
}

/** Rend une réponse de nouveau active (demande rouverte après un désistement). */
export async function reviveResponse(tx: Tx, participationId: string, now: Date) {
  await tx.update(relayResponse).set({ status: "sent", endedAt: null, endReason: null, updatedAt: now }).where(eq(relayResponse.participationId, participationId));
  await tx.update(participation).set({ status: "interested", endedAt: null, endReason: null }).where(eq(participation.id, participationId));
}

export interface TrustCounters {
  relaysDone: number;
  helpsResolved: number;
  lateCancellations: number;
}

/**
 * Compteurs factuels publics sur 12 mois glissants (pas de note globale) : relais réalisés (en tant que relais),
 * dépannages résolus (initiateur ou réponse retenue),
 * annulations de dernière minute non écartées par le CRC.
 */
export async function trustCounters(tx: Tx, accountIds: string[], now: Date): Promise<Map<string, TrustCounters>> {
  const map = new Map<string, TrustCounters>(accountIds.map((id) => [id, { relaysDone: 0, helpsResolved: 0, lateCancellations: 0 }]));
  if (accountIds.length === 0) return map;
  const since = new Date(now);
  since.setUTCMonth(since.getUTCMonth() - RELAY_COUNTERS_MONTHS);
  const list = sql.join(accountIds.map((x) => sql`${x}::uuid`), sql`, `);
  const done = await tx.execute<{ account_id: string; n: number }>(sql`
    SELECT pa.account_id, count(*)::int AS n FROM relay_response rr
    JOIN participation pa ON pa.id = rr.participation_id
    JOIN relay_request r ON r.interaction_id = pa.interaction_id
    WHERE rr.status = 'confirmed' AND r.status = 'done' AND r.done_at >= ${since.toISOString()}::timestamptz
      AND pa.account_id IN (${list})
    GROUP BY pa.account_id`);
  for (const d of done) map.get(d.account_id)!.relaysDone = Number(d.n);
  // Dépannages résolus avec au moins une réponse retenue : comptés pour l'initiateur et pour chaque membre retenu.
  const helps = await tx.execute<{ account_id: string; n: number }>(sql`
    SELECT account_id, count(DISTINCT interaction_id)::int AS n FROM (
      SELECT i.initiator_id AS account_id, i.id AS interaction_id FROM help_post h JOIN interaction i ON i.id = h.interaction_id
      WHERE h.close_reason = 'resolved' AND i.closed_at >= ${since.toISOString()}::timestamptz
      UNION ALL
      SELECT pa.account_id, pa.interaction_id FROM help_response hr
      JOIN participation pa ON pa.id = hr.participation_id
      JOIN help_post h ON h.interaction_id = pa.interaction_id JOIN interaction i ON i.id = h.interaction_id
      WHERE hr.status = 'retained' AND h.close_reason = 'resolved' AND i.closed_at >= ${since.toISOString()}::timestamptz
    ) x WHERE account_id IN (${list})
    GROUP BY account_id`);
  for (const h of helps) map.get(h.account_id)!.helpsResolved = Number(h.n);
  const late = await tx.execute<{ account_id: string; n: number }>(sql`
    SELECT account_id, count(*)::int AS n FROM late_cancellation
    WHERE voided_at IS NULL AND created_at >= ${since.toISOString()}::timestamptz AND account_id IN (${list})
    GROUP BY account_id`);
  for (const l of late) map.get(l.account_id)!.lateCancellations = Number(l.n);
  return map;
}

