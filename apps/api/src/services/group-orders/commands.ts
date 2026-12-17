/**
 * Actions de Commander ensemble. Chacune : transaction, commande verrouillée, vérification par la machine à états,
 * changement, recalcul des cumuls, journal et notifications. Si une vérification échoue, rien n'est écrit.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  DEADLINE_MAX_DAYS,
  DEADLINE_MIN_DAYS,
  addDaysYmd,
  endOfParisDay,
  generateEcCode,
  parisYmd,
  type CreateGroupOrderBody,
  type ProposalRole,
  type UpdateGroupOrderBody,
} from "@equideos/shared";
import {
  deadlineExtension,
  deadlineExtensionVote,
  groupOrder,
  groupOrderParticipation,
  interaction,
  participation,
  profile,
  roleProposal,
} from "../../db/schema";
import type { Db, Tx } from "../../db/client";
import { AppError, notFound } from "../../lib/errors";
import { actorRole, type Actor } from "../actor";
import { audit } from "../audit";
import { crcAccounts, notify } from "../notify";
import { findCommuneByPostalCode, lookupZone, type ZoneLookup } from "../zones";
import { postSystemMessage } from "../conversations";
import {
  ACTIVE,
  activeParticipantIds,
  assertCan,
  loadForAction,
  pseudoOf,
  recompute,
  type OrderRow,
  type ViewerState,
} from "./core";

export interface Ctx {
  db: Db;
  actor: Actor;
  now?: Date;
  requestId?: string;
}

const log = (c: Ctx, order: OrderRow, action: string, before: unknown, after: unknown, reason?: string | null) => (tx: Tx) =>
  audit(tx, {
    actorId: c.actor.accountId,
    actorRole: actorRole(c.actor),
    entityType: "group_order",
    entityId: order.interactionId,
    action,
    before,
    after,
    reason: reason ?? null,
    requestId: c.requestId ?? null,
  });

/* ───────────── Création, brouillon, publication ───────────── */

async function resolveZone(tx: Tx, postalCode: string, now: Date): Promise<ZoneLookup & { thresholdCents: number }> {
  const zone = await lookupZone(tx, postalCode, now);
  if (!zone) throw new AppError(422, "ZONE_UNKNOWN", "Ce code postal n'est pas encore couvert par la grille de livraison. Le service client peut vous aider.");
  if (zone.thresholdCents === null)
    throw new AppError(
      422,
      "ZONE_NOT_SERVED",
      "Pas de commande groupée dans cette zone : Équidéos n'y livre pas régulièrement. Vous pouvez rejoindre une commande d'une autre zone et aller chercher votre part chez le réceptionnaire.",
    );
  return zone as ZoneLookup & { thresholdCents: number };
}

async function resolveCommune(tx: Tx, postalCode: string, insee?: string) {
  const c = await findCommuneByPostalCode(tx, postalCode, insee);
  if (!c) throw new AppError(422, "COMMUNE_NOT_FOUND", "Commune introuvable pour ce code postal. Corrigez-le ou contactez le service client.");
  return c;
}

function assertDeadlineInFuture(ymd: string, now: Date) {
  if (ymd <= parisYmd(now)) throw new AppError(422, "DEADLINE_INVALID", "La date limite doit être dans le futur.");
}

async function newEcCode(tx: Tx): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = generateEcCode();
    const [exists] = await tx.select({ x: groupOrder.interactionId }).from(groupOrder).where(eq(groupOrder.ecCode, code)).limit(1);
    if (!exists) return code;
  }
  throw new AppError(500, "EC_CODE_EXHAUSTED", "Impossible de créer un identifiant, réessayez.");
}

export async function createDraft(c: Ctx, body: CreateGroupOrderBody): Promise<{ id: string; ecCode: string }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const zone = await resolveZone(tx, body.postalCode, now);
    const commune = await resolveCommune(tx, body.postalCode, body.communeInsee);
    assertDeadlineInFuture(body.deadline, now);
    const ecCode = await newEcCode(tx);
    const [i] = await tx
      .insert(interaction)
      .values({
        service: "group_order",
        initiatorId: c.actor.accountId,
        communeInsee: commune.insee,
        lat: commune.lat,
        lon: commune.lon,
        deadlineAt: endOfParisDay(body.deadline),
      })
      .returning({ id: interaction.id });
    const id = i!.id;
    await tx.insert(groupOrder).values({
      interactionId: id,
      ecCode,
      deliveryPostalCode: body.postalCode,
      zoneId: zone.zoneId,
      gridVersionId: zone.gridVersionId,
      thresholdCents: zone.thresholdCents,
      receiverId: c.actor.accountId,
      receiverLater: body.receiverLater ?? false,
      description: body.description ?? null,
    });
    const [p] = await tx
      .insert(participation)
      .values({ interactionId: id, accountId: c.actor.accountId, status: "interested", joinedAt: now })
      .returning({ id: participation.id });
    await tx.insert(groupOrderParticipation).values({ participationId: p!.id, estimateCents: body.estimateCents });
    const order = (await loadForAction(tx, c.actor, id, now)).order;
    await recompute(tx, order, now, c.actor.accountId);
    await log(c, order, "create_draft", null, { ecCode, zone: zone.zoneCode, thresholdCents: zone.thresholdCents, estimateCents: body.estimateCents })(tx);
    return { id, ecCode };
  });
}

/** Brouillon : tous les champs. Après publication : seulement la description, jusqu'à la date limite. */
export async function updateOrder(c: Ctx, id: string, body: UpdateGroupOrderBody): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    const lockedFields = (["postalCode", "communeInsee", "deadline", "estimateCents", "receiverLater"] as const).filter((k) => body[k] !== undefined);
    if (order.status !== "draft" && lockedFields.length > 0)
      throw new AppError(409, "FIELD_LOCKED", "Après publication, seule la description peut être modifiée.", { fields: lockedFields });
    assertCan(order.status === "draft" ? "edit_draft" : "edit_description", order, viewer, now);

    const goPatch: Partial<typeof groupOrder.$inferInsert> = {};
    const iPatch: Partial<typeof interaction.$inferInsert> = {};
    if (body.description !== undefined) goPatch.description = body.description || null;
    if (body.receiverLater !== undefined) goPatch.receiverLater = body.receiverLater;
    if ((body.postalCode !== undefined && body.postalCode !== order.deliveryPostalCode) || body.communeInsee !== undefined) {
      const postalCode = body.postalCode ?? order.deliveryPostalCode;
      const zone = await resolveZone(tx, postalCode, now);
      const commune = await resolveCommune(tx, postalCode, body.communeInsee);
      Object.assign(goPatch, { deliveryPostalCode: postalCode, zoneId: zone.zoneId, gridVersionId: zone.gridVersionId, thresholdCents: zone.thresholdCents });
      Object.assign(iPatch, { communeInsee: commune.insee, lat: commune.lat, lon: commune.lon });
    }
    if (body.deadline !== undefined) {
      assertDeadlineInFuture(body.deadline, now);
      iPatch.deadlineAt = endOfParisDay(body.deadline);
    }
    if (Object.keys(goPatch).length) await tx.update(groupOrder).set(goPatch).where(eq(groupOrder.interactionId, id));
    if (Object.keys(iPatch).length) await tx.update(interaction).set(iPatch).where(eq(interaction.id, id));
    if (body.estimateCents !== undefined && viewer.my) {
      await tx.update(groupOrderParticipation).set({ estimateCents: body.estimateCents }).where(eq(groupOrderParticipation.participationId, viewer.my.id));
    }
    const fresh = (await loadForAction(tx, c.actor, id, now)).order;
    await recompute(tx, fresh, now, c.actor.accountId);
    await log(c, order, "update", { description: order.description, postalCode: order.deliveryPostalCode, deadlineAt: order.deadlineAt, estimateCents: viewer.my?.estimateCents }, body)(tx);
  });
}

async function zoneOfAccount(tx: Tx, accountId: string, now: Date): Promise<string | null> {
  const [p] = await tx.select({ postalCode: profile.postalCode }).from(profile).where(eq(profile.accountId, accountId));
  if (!p) return null;
  return (await lookupZone(tx, p.postalCode, now))?.zoneId ?? null;
}

async function assertReceiverInZone(tx: Tx, order: OrderRow, receiverId: string, now: Date) {
  if ((await zoneOfAccount(tx, receiverId, now)) !== order.zoneId)
    throw new AppError(422, "RECEIVER_OUT_OF_ZONE", "Le réceptionnaire doit habiter dans la zone de livraison de la commande.");
}

export async function publish(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    assertCan("publish", order, viewer, now);
    const today = parisYmd(now);
    const deadline = parisYmd(order.deadlineAt);
    if (deadline < addDaysYmd(today, DEADLINE_MIN_DAYS) || deadline > addDaysYmd(today, DEADLINE_MAX_DAYS))
      throw new AppError(422, "DEADLINE_OUT_OF_RANGE", `La date limite doit être entre ${DEADLINE_MIN_DAYS} et ${DEADLINE_MAX_DAYS} jours après la publication.`);
    await assertReceiverInZone(tx, order, order.receiverId, now);
    // La zone et le seuil sont recalculés à la publication puis figés : la grille a pu changer depuis le brouillon.
    const zone = await resolveZone(tx, order.deliveryPostalCode, now);
    await tx
      .update(groupOrder)
      .set({ status: "seeking", zoneId: zone.zoneId, gridVersionId: zone.gridVersionId, thresholdCents: zone.thresholdCents })
      .where(eq(groupOrder.interactionId, id));
    await tx.update(interaction).set({ publishedAt: now }).where(eq(interaction.id, id));
    const published: OrderRow = { ...order, status: "seeking", zoneId: zone.zoneId, gridVersionId: zone.gridVersionId, thresholdCents: zone.thresholdCents, publishedAt: now };
    await recompute(tx, published, now, c.actor.accountId);
    await log(c, order, "publish", { status: "draft" }, { status: "seeking", thresholdCents: zone.thresholdCents })(tx);
    await notifyNearby(tx, published, now);
  });
}

/** Alerte « Nouvelle commande près de moi » : membres validés de la même zone dont le rayon couvre la commune. */
async function notifyNearby(tx: Tx, order: OrderRow, now: Date) {
  const candidates = await tx.execute<{ account_id: string; postal_code: string }>(sql`
    SELECT p.account_id, p.postal_code
    FROM profile p
    JOIN account a ON a.id = p.account_id AND a.status = 'validated'
    JOIN interaction i ON i.id = ${order.interactionId}
    WHERE p.account_id <> ${order.initiatorId}
      AND ST_DWithin(p.approx_point, i.approx_point, p.radius_km * 1000)
      AND NOT EXISTS (SELECT 1 FROM block b WHERE (b.blocker_id = p.account_id AND b.blocked_id = ${order.initiatorId})
                                            OR (b.blocker_id = ${order.initiatorId} AND b.blocked_id = p.account_id))
    LIMIT 2000`);
  const recipients: string[] = [];
  for (const r of candidates) {
    if ((await lookupZone(tx, r.postal_code, now))?.zoneId === order.zoneId) recipients.push(r.account_id);
  }
  await notify(tx, recipients, "new_nearby", { interactionId: order.interactionId, payload: { ecCode: order.ecCode } });
}

/* ───────────── Annulation, date limite, report ───────────── */

export async function cancelOrder(c: Ctx, id: string, reason: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    assertCan("cancel_order", order, viewer, now);
    const others = (await activeParticipantIds(tx, id)).filter((a) => a !== order.initiatorId);
    await closeOrder(tx, order, "cancelled", now, "order_cancelled");
    await tx.update(groupOrder).set({ cancelReason: reason }).where(eq(groupOrder.interactionId, id));
    await recompute(tx, { ...order, status: "cancelled" }, now, c.actor.accountId);
    await log(c, order, "cancel", { status: order.status }, { status: "cancelled" }, reason)(tx);
    await postSystemMessage(tx, id, "La commande groupée a été annulée par l'initiateur.", now);
    await notify(tx, others, "order_cancelled", { interactionId: id, payload: { ecCode: order.ecCode, reason } });
    if (order.status === "ordering")
      await notify(tx, await crcAccounts(tx), "crc_late_cancellation", { interactionId: id, payload: { ecCode: order.ecCode, reason } });
  });
}

/** Clôt une commande (annulée ou expirée) : participations actives annulées, report et propositions en cours fermés. */
export async function closeOrder(tx: Tx, order: OrderRow, status: "cancelled" | "expired", now: Date, endReason: string) {
  await tx
    .update(participation)
    .set({ status: "cancelled", endedAt: now, endReason })
    .where(and(eq(participation.interactionId, order.interactionId), inArray(participation.status, ACTIVE)));
  await tx
    .update(deadlineExtension)
    .set({ status: "rejected", decidedAt: now })
    .where(and(eq(deadlineExtension.interactionId, order.interactionId), eq(deadlineExtension.status, "pending")));
  await revokePendingProposals(tx, order.interactionId, now);
  await tx.update(groupOrder).set({ status }).where(eq(groupOrder.interactionId, order.interactionId));
  await tx.update(interaction).set({ closedAt: now }).where(eq(interaction.id, order.interactionId));
}

export async function revokePendingProposals(tx: Tx, interactionId: string, now: Date, candidateId?: string) {
  await tx
    .update(roleProposal)
    .set({ revokedAt: now })
    .where(
      and(
        eq(roleProposal.interactionId, interactionId),
        isNull(roleProposal.answer),
        isNull(roleProposal.revokedAt),
        candidateId ? eq(roleProposal.candidateId, candidateId) : undefined,
      ),
    );
}

export async function advanceDeadline(c: Ctx, id: string, deadline: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    assertCan("advance_deadline", order, viewer, now);
    const today = parisYmd(now);
    const minYmd = [addDaysYmd(today, 1), addDaysYmd(parisYmd(order.publishedAt ?? now), DEADLINE_MIN_DAYS)].sort().at(-1)!;
    if (deadline >= parisYmd(order.deadlineAt) || deadline < minYmd)
      throw new AppError(422, "DEADLINE_INVALID", `La nouvelle date doit être avant la date actuelle et au plus tôt le ${minYmd}.`);
    await tx.update(interaction).set({ deadlineAt: endOfParisDay(deadline) }).where(eq(interaction.id, id));
    await log(c, order, "advance_deadline", { deadlineAt: order.deadlineAt }, { deadline })(tx);
  });
}

export async function proposeExtension(c: Ctx, id: string, deadline: string, message?: string): Promise<{ id: string; applied: boolean }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    assertCan("propose_extension", order, viewer, now);
    const max = addDaysYmd(parisYmd(order.publishedAt ?? now), DEADLINE_MAX_DAYS);
    if (deadline <= parisYmd(order.deadlineAt) || deadline > max)
      throw new AppError(422, "DEADLINE_INVALID", `La nouvelle date doit être après la date actuelle et au plus tard le ${max}.`);
    const [ext] = await tx
      .insert(deadlineExtension)
      .values({ interactionId: id, currentDeadlineAt: order.deadlineAt, proposedDeadlineAt: endOfParisDay(deadline), message: message ?? null })
      .returning();
    await log(c, order, "propose_extension", { deadlineAt: order.deadlineAt }, { deadline, message })(tx);
    const applied = await settleExtension(tx, order, ext!, now);
    if (!applied) {
      const others = (await activeParticipantIds(tx, id)).filter((a) => a !== order.initiatorId);
      await notify(tx, others, "extension_requested", { interactionId: id, payload: { ecCode: order.ecCode, deadline, message } });
    }
    return { id: ext!.id, applied };
  });
}

/**
 * Applique le report si TOUS les participants actifs (hors initiateur) ont dit oui ; le rejette au premier non.
 * Renvoie true si le report vient d'être appliqué.
 */
export async function settleExtension(tx: Tx, order: OrderRow, ext: typeof deadlineExtension.$inferSelect, now: Date): Promise<boolean> {
  const voters = (await activeParticipantIds(tx, order.interactionId)).filter((a) => a !== order.initiatorId);
  const votes = await tx.select().from(deadlineExtensionVote).where(eq(deadlineExtensionVote.extensionId, ext.id));
  const relevant = votes.filter((v) => voters.includes(v.accountId));
  if (relevant.some((v) => !v.accept)) {
    await tx.update(deadlineExtension).set({ status: "rejected", decidedAt: now }).where(eq(deadlineExtension.id, ext.id));
    await notify(tx, [order.initiatorId], "extension_rejected", { interactionId: order.interactionId, payload: { ecCode: order.ecCode } });
    return false;
  }
  if (voters.every((a) => relevant.some((v) => v.accountId === a && v.accept))) {
    await tx.update(deadlineExtension).set({ status: "accepted", decidedAt: now }).where(eq(deadlineExtension.id, ext.id));
    await tx.update(interaction).set({ deadlineAt: ext.proposedDeadlineAt }).where(eq(interaction.id, order.interactionId));
    await audit(tx, {
      actorId: null,
      actorRole: "system",
      entityType: "group_order",
      entityId: order.interactionId,
      action: "extension_applied",
      before: { deadlineAt: ext.currentDeadlineAt },
      after: { deadlineAt: ext.proposedDeadlineAt },
    });
    await notify(tx, [order.initiatorId, ...voters], "extension_accepted", {
      interactionId: order.interactionId,
      payload: { ecCode: order.ecCode, deadline: parisYmd(ext.proposedDeadlineAt) },
    });
    return true;
  }
  return false;
}

export async function voteExtension(c: Ctx, extensionId: string, accept: boolean): Promise<{ status: string }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const [found] = await tx.select({ interactionId: deadlineExtension.interactionId }).from(deadlineExtension).where(eq(deadlineExtension.id, extensionId));
    if (!found) throw notFound();
    const { order, viewer } = await loadForAction(tx, c.actor, found.interactionId, now);
    if (viewer.pendingExtension?.id !== extensionId) throw new AppError(409, "INVALID_STATE", "Cette demande de report est close.");
    assertCan("vote_extension", order, viewer, now);
    await tx.insert(deadlineExtensionVote).values({ extensionId, accountId: c.actor.accountId, accept, votedAt: now });
    await log(c, order, "vote_extension", null, { extensionId, accept })(tx);
    await settleExtension(tx, order, viewer.pendingExtension, now);
    const [after] = await tx.select({ status: deadlineExtension.status }).from(deadlineExtension).where(eq(deadlineExtension.id, extensionId));
    return { status: after!.status };
  });
}

/* ───────────── Rôles ───────────── */

export async function proposeRole(c: Ctx, id: string, role: ProposalRole, candidatePseudo: string): Promise<{ id: string }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    assertCan("propose_role", order, viewer, now);
    const [cand] = await tx
      .select({ accountId: participation.accountId })
      .from(participation)
      .innerJoin(profile, eq(profile.accountId, participation.accountId))
      .where(and(eq(participation.interactionId, id), inArray(participation.status, ACTIVE), sql`${profile.pseudo} = ${candidatePseudo}`));
    if (!cand || cand.accountId === order.initiatorId) throw new AppError(422, "CANDIDATE_INVALID", "Le candidat doit être un autre participant de la commande.");
    if (role === "receiver") {
      if (cand.accountId === order.receiverId) throw new AppError(422, "CANDIDATE_INVALID", "Ce participant est déjà réceptionnaire.");
      await assertReceiverInZone(tx, order, cand.accountId, now);
    }
    await tx.update(roleProposal).set({ revokedAt: now }).where(and(eq(roleProposal.interactionId, id), eq(roleProposal.role, role), isNull(roleProposal.answer), isNull(roleProposal.revokedAt)));
    const [p] = await tx.insert(roleProposal).values({ interactionId: id, role, candidateId: cand.accountId, proposedBy: c.actor.accountId, createdAt: now }).returning({ id: roleProposal.id });
    await log(c, order, "propose_role", null, { role, candidateId: cand.accountId })(tx);
    await notify(tx, [cand.accountId], "role_proposed", { interactionId: id, payload: { ecCode: order.ecCode, role } });
    return { id: p!.id };
  });
}

async function loadProposal(tx: Tx, proposalId: string) {
  const [p] = await tx.select().from(roleProposal).where(eq(roleProposal.id, proposalId));
  if (!p) throw notFound();
  return p;
}

export async function answerRole(c: Ctx, proposalId: string, accept: boolean): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const p = await loadProposal(tx, proposalId);
    const { order, viewer } = await loadForAction(tx, c.actor, p.interactionId, now);
    if (viewer.pendingProposalForMe?.id !== proposalId) throw new AppError(409, "INVALID_STATE", "Cette proposition n'est plus en attente.");
    assertCan("answer_role_proposal", order, viewer, now);
    if (accept && p.role === "receiver") await assertReceiverInZone(tx, order, c.actor.accountId, now);
    await tx.update(roleProposal).set({ answer: accept ? "accepted" : "declined", answeredAt: now }).where(eq(roleProposal.id, proposalId));
    if (accept) {
      if (p.role === "receiver") await tx.update(groupOrder).set({ receiverId: c.actor.accountId, receiverLater: false }).where(eq(groupOrder.interactionId, order.interactionId));
      else await tx.update(interaction).set({ initiatorId: c.actor.accountId }).where(eq(interaction.id, order.interactionId));
    }
    await log(c, order, accept ? "accept_role" : "decline_role", { receiverId: order.receiverId, initiatorId: order.initiatorId }, { role: p.role, accountId: c.actor.accountId })(tx);
    await notify(tx, [p.proposedBy], "role_answered", { interactionId: order.interactionId, payload: { ecCode: order.ecCode, role: p.role, accepted: accept } });
  });
}

export async function revokeRole(c: Ctx, proposalId: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const p = await loadProposal(tx, proposalId);
    const { order } = await loadForAction(tx, c.actor, p.interactionId, now);
    if (order.initiatorId !== c.actor.accountId) throw new AppError(403, "NOT_ALLOWED_FOR_ROLE", "Seul l'initiateur peut retirer une proposition.");
    if (p.answer || p.revokedAt) throw new AppError(409, "INVALID_STATE", "Cette proposition n'est plus en attente.");
    await tx.update(roleProposal).set({ revokedAt: now }).where(eq(roleProposal.id, proposalId));
    await log(c, order, "revoke_role", null, { proposalId })(tx);
  });
}

/* ───────────── Livraison ───────────── */

export async function declareDelivered(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    assertCan("declare_delivered", order, viewer, now);
    await tx.update(groupOrder).set({ status: "delivered", deliveredAt: now }).where(eq(groupOrder.interactionId, id));
    await log(c, order, "delivered", { status: order.status }, { status: "delivered" })(tx);
    await postSystemMessage(tx, id, "Livraison effectuée chez le réceptionnaire.", now);
    await notify(tx, await activeParticipantIds(tx, id), "delivered", { interactionId: id, payload: { ecCode: order.ecCode } });
  });
}

export async function terminate(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    assertCan("terminate", order, viewer, now);
    await tx.update(groupOrder).set({ status: "terminated", terminatedAt: now }).where(eq(groupOrder.interactionId, id));
    await tx.update(interaction).set({ closedAt: now }).where(eq(interaction.id, id));
    await log(c, order, "terminate", { status: order.status }, { status: "terminated" })(tx);
  });
}

/* ───────────── Participation ───────────── */

function belowThresholdGuard(order: OrderRow, newTotal: number, confirm: boolean | undefined) {
  if (order.status === "franco_reached" && newTotal < order.thresholdCents && !confirm)
    throw new AppError(409, "WOULD_DROP_BELOW_THRESHOLD", "Cette modification fait repasser la commande sous le franco. Confirmez pour continuer.", {
      missingCents: order.thresholdCents - newTotal,
    });
}

function mine(v: ViewerState) {
  if (!v.my) throw new AppError(409, "PARTICIPATION_STATE", "Vous ne participez pas à cette commande.");
  return v.my;
}

export async function join(c: Ctx, id: string, estimateCents: number): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    if (viewer.blocked) throw notFound();
    assertCan("join", order, viewer, now);
    const [p] = await tx.insert(participation).values({ interactionId: id, accountId: c.actor.accountId, status: "interested", joinedAt: now }).returning({ id: participation.id });
    await tx.insert(groupOrderParticipation).values({ participationId: p!.id, estimateCents });
    await log(c, order, "join", null, { estimateCents })(tx);
    await notify(tx, [order.initiatorId], "member_joined", { interactionId: id, payload: { ecCode: order.ecCode } });
    await postSystemMessage(tx, id, `${await pseudoOf(tx, c.actor.accountId)} a rejoint la commande.`, now);
    await recompute(tx, order, now, c.actor.accountId);
  });
}

export async function editEstimate(c: Ctx, id: string, estimateCents: number, confirmBelowThreshold?: boolean): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    assertCan("edit_estimate", order, viewer, now);
    const my = mine(viewer);
    belowThresholdGuard(order, order.totalCents - my.estimateCents + estimateCents, confirmBelowThreshold);
    await tx.update(groupOrderParticipation).set({ estimateCents }).where(eq(groupOrderParticipation.participationId, my.id));
    await log(c, order, "edit_estimate", { estimateCents: my.estimateCents }, { estimateCents })(tx);
    await recompute(tx, order, now, c.actor.accountId);
  });
}

export async function withdraw(c: Ctx, id: string, confirmBelowThreshold?: boolean): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    assertCan("withdraw", order, viewer, now);
    const my = mine(viewer);
    belowThresholdGuard(order, order.totalCents - my.estimateCents, confirmBelowThreshold);
    await tx.update(participation).set({ status: "withdrawn", endedAt: now, endReason: "withdrawn" }).where(eq(participation.id, my.id));
    await revokePendingProposals(tx, id, now, c.actor.accountId);
    let current = order;
    if (order.receiverId === c.actor.accountId) {
      await tx.update(groupOrder).set({ receiverId: order.initiatorId }).where(eq(groupOrder.interactionId, id));
      current = { ...order, receiverId: order.initiatorId };
      await notify(tx, [order.initiatorId], "receiver_left", { interactionId: id, payload: { ecCode: order.ecCode } });
    }
    await log(c, order, "withdraw", { status: my.status, estimateCents: my.estimateCents }, { status: "withdrawn" })(tx);
    await postSystemMessage(tx, id, `${await pseudoOf(tx, c.actor.accountId)} a quitté la commande.`, now);
    const after = await recompute(tx, current, now, c.actor.accountId);
    if (viewer.pendingExtension) await settleExtension(tx, after, viewer.pendingExtension, now);
  });
}

export async function declarePlaced(c: Ctx, id: string, actualCents?: number): Promise<{ warning?: "FRANCO_NOT_REACHED" }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    assertCan("declare_placed", order, viewer, now);
    const my = mine(viewer);
    if (actualCents !== undefined && actualCents !== my.estimateCents)
      await tx.update(groupOrderParticipation).set({ estimateCents: actualCents }).where(eq(groupOrderParticipation.participationId, my.id));
    await tx.update(groupOrderParticipation).set({ placedAt: now }).where(eq(groupOrderParticipation.participationId, my.id));
    await tx.update(participation).set({ status: "placed" }).where(eq(participation.id, my.id));
    await log(c, order, "declare_placed", { status: my.status, estimateCents: my.estimateCents }, { status: "placed", estimateCents: actualCents ?? my.estimateCents })(tx);
    const after = await recompute(tx, order, now, c.actor.accountId);
    return after.status === "seeking" ? { warning: "FRANCO_NOT_REACHED" as const } : {};
  });
}

export async function declarePaid(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    assertCan("declare_paid", order, viewer, now);
    const my = mine(viewer);
    await tx.update(groupOrderParticipation).set({ paidAt: now }).where(eq(groupOrderParticipation.participationId, my.id));
    await tx.update(participation).set({ status: "paid" }).where(eq(participation.id, my.id));
    await log(c, order, "declare_paid", { status: my.status }, { status: "paid" })(tx);
    await recompute(tx, order, now, c.actor.accountId);
  });
}

export async function cancelMyOrder(c: Ctx, id: string, reason: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { order, viewer } = await loadForAction(tx, c.actor, id, now);
    assertCan("cancel_my_order", order, viewer, now);
    const my = mine(viewer);
    await tx.update(participation).set({ status: "cancelled", endedAt: now, endReason: reason }).where(eq(participation.id, my.id));
    if (order.receiverId === c.actor.accountId && order.initiatorId !== c.actor.accountId) {
      await tx.update(groupOrder).set({ receiverId: order.initiatorId }).where(eq(groupOrder.interactionId, id));
      await notify(tx, [order.initiatorId], "receiver_left", { interactionId: id, payload: { ecCode: order.ecCode } });
    }
    await log(c, order, "cancel_my_order", { status: my.status }, { status: "cancelled" }, reason)(tx);
    await postSystemMessage(tx, id, `${await pseudoOf(tx, c.actor.accountId)} a annulé sa commande.`, now);
    if (order.initiatorId !== c.actor.accountId)
      await notify(tx, [order.initiatorId], "participant_cancelled", { interactionId: id, payload: { ecCode: order.ecCode } });
    await recompute(tx, order, now, c.actor.accountId);
  });
}

