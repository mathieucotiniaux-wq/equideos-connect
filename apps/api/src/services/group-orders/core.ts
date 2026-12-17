/**
 * Cœur de Commander ensemble : chargement verrouillé, contexte du demandeur, visibilité et recalcul des cumuls.
 * Toute action passe par ici, dans une transaction, la commande verrouillée (SELECT … FOR UPDATE).
 */
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  MAP_HIDE_AFTER_HOURS,
  denyReason,
  type ActionContext,
  type GroupOrderAction,
  type GroupOrderStatus,
  type ParticipationStatus,
} from "@equideos/shared";
import {
  block,
  deadlineExtension,
  deadlineExtensionVote,
  groupOrder,
  groupOrderParticipation,
  interaction,
  participation,
  roleProposal,
} from "../../db/schema";
import type { Tx } from "../../db/client";
import { AppError, notFound } from "../../lib/errors";
import { isCrc, type Actor } from "../actor";
import { audit } from "../audit";
import { notify } from "../notify";
import { postSystemMessage } from "../conversations";

export const ACTIVE: ParticipationStatus[] = ["interested", "placed", "paid"];

export type OrderRow = typeof groupOrder.$inferSelect & {
  initiatorId: string;
  deadlineAt: Date;
  publishedAt: Date | null;
  communeInsee: string;
  lat: number;
  lon: number;
  createdAt: Date;
};

async function selectOrder(tx: Tx, id: string, lock: boolean): Promise<OrderRow | null> {
  const q = tx
    .select({
      go: groupOrder,
      initiatorId: interaction.initiatorId,
      deadlineAt: interaction.deadlineAt,
      publishedAt: interaction.publishedAt,
      communeInsee: interaction.communeInsee,
      lat: interaction.lat,
      lon: interaction.lon,
      createdAt: interaction.createdAt,
    })
    .from(groupOrder)
    .innerJoin(interaction, eq(interaction.id, groupOrder.interactionId))
    .where(eq(groupOrder.interactionId, id));
  const rows = lock ? await q.for("update") : await q;
  const r = rows[0];
  if (!r) return null;
  const { go, ...rest } = r;
  return { ...go, ...rest };
}

export const loadOrder = (tx: Tx, id: string) => selectOrder(tx, id, false);
export const loadOrderForUpdate = (tx: Tx, id: string) => selectOrder(tx, id, true);

export interface ViewerState {
  actor: Actor;
  /** Participation la plus récente du demandeur sur cette commande. */
  my: { id: string; status: ParticipationStatus; estimateCents: number; placedAt: Date | null; paidAt: Date | null } | null;
  activeCount: number;
  pendingExtension: typeof deadlineExtension.$inferSelect | null;
  hasVotedExtension: boolean;
  myVote: boolean | null;
  pendingProposalForMe: typeof roleProposal.$inferSelect | null;
  blocked: boolean;
}

export async function isBlockedBetween(tx: Tx, a: string, b: string): Promise<boolean> {
  if (a === b) return false;
  const rows = await tx
    .select({ x: block.blockerId })
    .from(block)
    .where(or(and(eq(block.blockerId, a), eq(block.blockedId, b)), and(eq(block.blockerId, b), eq(block.blockedId, a))))
    .limit(1);
  return rows.length > 0;
}

export async function loadViewer(tx: Tx, order: OrderRow, actor: Actor): Promise<ViewerState> {
  const [mine] = await tx
    .select({
      id: participation.id,
      status: participation.status,
      estimateCents: groupOrderParticipation.estimateCents,
      placedAt: groupOrderParticipation.placedAt,
      paidAt: groupOrderParticipation.paidAt,
    })
    .from(participation)
    .innerJoin(groupOrderParticipation, eq(groupOrderParticipation.participationId, participation.id))
    .where(and(eq(participation.interactionId, order.interactionId), eq(participation.accountId, actor.accountId)))
    .orderBy(desc(participation.joinedAt), desc(participation.id))
    .limit(1);
  const [{ n }] = (await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(participation)
    .where(and(eq(participation.interactionId, order.interactionId), inArray(participation.status, ACTIVE)))) as [{ n: number }];
  const [ext] = await tx
    .select()
    .from(deadlineExtension)
    .where(and(eq(deadlineExtension.interactionId, order.interactionId), eq(deadlineExtension.status, "pending")))
    .limit(1);
  let myVote: boolean | null = null;
  if (ext) {
    const [v] = await tx
      .select({ accept: deadlineExtensionVote.accept })
      .from(deadlineExtensionVote)
      .where(and(eq(deadlineExtensionVote.extensionId, ext.id), eq(deadlineExtensionVote.accountId, actor.accountId)));
    myVote = v ? v.accept : null;
  }
  const [prop] = await tx
    .select()
    .from(roleProposal)
    .where(
      and(
        eq(roleProposal.interactionId, order.interactionId),
        eq(roleProposal.candidateId, actor.accountId),
        isNull(roleProposal.answer),
        isNull(roleProposal.revokedAt),
      ),
    )
    .limit(1);
  return {
    actor,
    my: mine ?? null,
    activeCount: n,
    pendingExtension: ext ?? null,
    hasVotedExtension: myVote !== null,
    myVote,
    pendingProposalForMe: prop ?? null,
    blocked: await isBlockedBetween(tx, actor.accountId, order.initiatorId),
  };
}

export function actionContext(order: OrderRow, v: ViewerState, now: Date): ActionContext {
  return {
    orderStatus: order.status,
    deadlinePassed: now.getTime() > order.deadlineAt.getTime(),
    isInitiator: order.initiatorId === v.actor.accountId,
    isReceiver: order.receiverId === v.actor.accountId,
    myParticipation: v.my?.status ?? null,
    activeCount: v.activeCount,
    hasPendingExtension: v.pendingExtension !== null,
    hasVotedExtension: v.hasVotedExtension,
    hasPendingProposalForMe: v.pendingProposalForMe !== null,
  };
}

const PUBLIC_STATUSES: GroupOrderStatus[] = ["seeking", "franco_reached", "ordering", "expired"];

/** Règle « Qui peut lire quoi » : une commande invisible renvoie 404, jamais 403. */
export function canView(order: OrderRow, v: ViewerState, now: Date): boolean {
  if (isCrc(v.actor)) return true;
  if (order.initiatorId === v.actor.accountId) return true;
  if (v.my) return true;
  if (v.blocked) return false;
  if (!PUBLIC_STATUSES.includes(order.status)) return false;
  return now.getTime() <= order.deadlineAt.getTime() + MAP_HIDE_AFTER_HOURS * 3600_000;
}

/** Le demandeur voit pseudos et statuts des autres seulement s'il est participant actif, initiateur ou CRC. */
export function isInsider(order: OrderRow, v: ViewerState): boolean {
  return isCrc(v.actor) || order.initiatorId === v.actor.accountId || (v.my !== null && ACTIVE.includes(v.my.status));
}

const DENY_MESSAGES: Record<string, [number, string]> = {
  NOT_ALLOWED_FOR_ROLE: [403, "Cette action est réservée à un autre rôle sur cette commande."],
  INVALID_STATE: [409, "Cette action n'est plus possible à ce stade de la commande."],
  DEADLINE_PASSED: [409, "La date limite de cette commande est passée."],
  PARTICIPATION_STATE: [409, "Votre participation ne permet pas cette action."],
};

/** Vérifie l'action avec la machine à états partagée ; lève une erreur métier sinon. */
export function assertCan(action: GroupOrderAction, order: OrderRow, v: ViewerState, now: Date): void {
  const reason = denyReason(action, actionContext(order, v, now));
  if (reason) {
    const [status, message] = DENY_MESSAGES[reason]!;
    throw new AppError(status, reason, message, { action });
  }
}

/** Charge la commande verrouillée et le contexte du demandeur ; 404 si elle lui est invisible. */
export async function loadForAction(tx: Tx, actor: Actor, id: string, now: Date) {
  const order = await loadOrderForUpdate(tx, id);
  if (!order) throw notFound();
  const viewer = await loadViewer(tx, order, actor);
  if (!canView(order, viewer, now)) throw notFound();
  return { order, viewer };
}

export async function activeParticipantIds(tx: Tx, interactionId: string): Promise<string[]> {
  const rows = await tx
    .select({ accountId: participation.accountId })
    .from(participation)
    .where(and(eq(participation.interactionId, interactionId), inArray(participation.status, ACTIVE)));
  return rows.map((r) => r.accountId);
}

export interface Totals {
  totalCents: number;
  placedCents: number;
  paidCents: number;
  participantCount: number;
  paidCount: number;
}

export async function computeTotals(tx: Tx, interactionId: string): Promise<Totals> {
  const [t] = await tx
    .select({
      totalCents: sql<number>`coalesce(sum(${groupOrderParticipation.estimateCents}) filter (where ${participation.status} in ('interested','placed','paid')), 0)::int`,
      placedCents: sql<number>`coalesce(sum(${groupOrderParticipation.estimateCents}) filter (where ${participation.status} in ('placed','paid')), 0)::int`,
      paidCents: sql<number>`coalesce(sum(${groupOrderParticipation.estimateCents}) filter (where ${participation.status} = 'paid'), 0)::int`,
      participantCount: sql<number>`count(*) filter (where ${participation.status} in ('interested','placed','paid'))::int`,
      paidCount: sql<number>`count(*) filter (where ${participation.status} = 'paid')::int`,
    })
    .from(participation)
    .innerJoin(groupOrderParticipation, eq(groupOrderParticipation.participationId, participation.id))
    .where(eq(participation.interactionId, interactionId));
  return t!;
}

/**
 * Recalcule les cumuls et applique les passages automatiques qui en dépendent :
 * Recherche ⇄ Franco atteint, et Commandes en cours → Complétée.
 * À appeler après chaque changement de participation, dans la même transaction.
 */
export async function recompute(tx: Tx, order: OrderRow, now: Date, actorId: string | null): Promise<OrderRow> {
  const t = await computeTotals(tx, order.interactionId);
  let status = order.status;
  const patch: Partial<typeof groupOrder.$inferInsert> = {
    totalCents: t.totalCents,
    placedCents: t.placedCents,
    paidCents: t.paidCents,
    participantCount: t.participantCount,
  };
  const participants = () => activeParticipantIds(tx, order.interactionId);
  const beforeDeadline = now.getTime() <= order.deadlineAt.getTime();

  if (status === "seeking" && beforeDeadline && t.totalCents >= order.thresholdCents) {
    status = "franco_reached";
    patch.francoReachedAt = order.francoReachedAt ?? now;
    await notify(tx, await participants(), "franco_reached", { interactionId: order.interactionId, payload: { ecCode: order.ecCode } });
    await postSystemMessage(tx, order.interactionId, "Franco atteint : chacun peut passer sa commande sur equideos.fr.", now);
  } else if (status === "franco_reached" && beforeDeadline && t.totalCents < order.thresholdCents) {
    status = "seeking";
    await notify(tx, [order.initiatorId], "below_threshold", {
      interactionId: order.interactionId,
      payload: { ecCode: order.ecCode, missingCents: order.thresholdCents - t.totalCents },
    });
    await postSystemMessage(tx, order.interactionId, "La commande est repassée sous le franco.", now);
  } else if (status === "ordering" && t.participantCount > 0 && t.paidCount === t.participantCount) {
    status = "completed";
    patch.completedAt = now;
    await notify(tx, await participants(), "completed", { interactionId: order.interactionId, payload: { ecCode: order.ecCode } });
    await postSystemMessage(tx, order.interactionId, "Tout le monde a réglé sa commande : en attente de livraison.", now);
  }

  if (status !== order.status) {
    patch.status = status;
    await audit(tx, {
      actorId,
      actorRole: "system",
      entityType: "group_order",
      entityId: order.interactionId,
      action: "status_auto",
      before: { status: order.status },
      after: { status },
    });
  }
  await tx.update(groupOrder).set(patch).where(eq(groupOrder.interactionId, order.interactionId));
  await tx.update(interaction).set({ version: sql`${interaction.version} + 1` }).where(eq(interaction.id, order.interactionId));
  return { ...order, ...patch, status } as OrderRow;
}

/** Arrondi des distances : au km jusqu'à 10 km, puis aux 5 km (jamais de position précise). */
export function roundDistanceKm(meters: number): number {
  const km = meters / 1000;
  if (km <= 10) return Math.max(1, Math.round(km));
  return Math.round(km / 5) * 5;
}

export async function pseudoOf(tx: Tx, accountId: string): Promise<string> {
  const rows = await tx.execute<{ pseudo: string }>(sql`SELECT pseudo FROM profile WHERE account_id = ${accountId}`);
  return rows[0]?.pseudo ?? "Un membre";
}
