/**
 * Actions de Se dépanner. Chacune : transaction, annonce verrouillée, vérification par la machine à états,
 * changement, journal et notifications. Si une vérification échoue, rien n'est écrit.
 */
import { eq, sql } from "drizzle-orm";
import {
  HELP_CANCEL_REASON_LABELS,
  HELP_CATEGORY_RULES,
  HELP_DEFAULT_DAYS,
  HELP_MAX_DAYS,
  HELP_MAX_OPEN,
  HELP_WARNING_VERSION,
  addDaysYmd,
  checkHelpText,
  normalizeText,
  parisYmd,
  type CreateHelpBody,
  type HelpAction,
  type HelpCancelReason,
  type HelpCloseReason,
  type HelpResponseBody,
  type UpdateHelpBody,
} from "@equideos/shared";
import { helpPost, helpResponse, interaction, participation } from "../../db/schema";
import type { Tx } from "../../db/client";
import { AppError } from "../../lib/errors";
import { crcAccounts, notify } from "../notify";
import { urgentRecipients } from "../proximity";
import { findCommuneByPostalCode } from "../zones";
import {
  activeHelpResponses,
  assertHelpCan,
  canViewHelp,
  endHelpResponse,
  helpAudit,
  helpContext,
  helpDeadlineAt,
  helpNotFound,
  helpResponseById,
  loadHelpForUpdate,
  loadHelpViewer,
  type Ctx,
  type HelpRow,
  type HelpViewer,
} from "./core";
import { ensurePrivateConversation, postHelpSystemMessage } from "./conversation";
import { purgeHelpPhotos } from "./photos";
import { recordDecision } from "../moderation";
import { displayWord, helpBlockedMessage } from "@equideos/shared";

/** Charge l'annonce verrouillée, vérifie qu'elle est visible et que l'action est permise. */
async function forAction(tx: Tx, c: Ctx, id: string, action: HelpAction, now: Date): Promise<{ help: HelpRow; v: HelpViewer }> {
  const help = await loadHelpForUpdate(tx, id);
  if (!help) throw helpNotFound();
  const v = await loadHelpViewer(tx, help, c.actor);
  if (!canViewHelp(help, v, now)) throw helpNotFound();
  const retained = v.isInitiator ? (await activeHelpResponses(tx, id)).filter((r) => r.status === "retained").length : 0;
  assertHelpCan(action, helpContext(help, v, retained));
  return { help, v };
}

const payloadOf = (help: HelpRow, extra: Record<string, unknown> = {}) => ({ kind: help.kind, product: help.product, ...extra });

/** Mots bloquants : refus avec l'explication. Mots à vérifier : renvoyés pour la file du CRC. */
function screen(text: string): string[] {
  const { blocked, review } = checkHelpText(text);
  if (blocked.length)
    throw new AppError(422, "HELP_FORBIDDEN", helpBlockedMessage(blocked), { words: blocked.map(displayWord) });
  return review;
}

function checkDays(today: string, deadline: string, dlc: string | null, limitFrom: string) {
  if (deadline < today) throw new AppError(422, "DEADLINE_PAST", "L'échéance ne peut pas être dans le passé.");
  if (deadline > addDaysYmd(limitFrom, HELP_MAX_DAYS))
    throw new AppError(422, "DEADLINE_TOO_FAR", `L'annonce dure au plus ${HELP_MAX_DAYS} jours après sa publication.`);
  if (dlc && deadline >= dlc) throw new AppError(422, "DEADLINE_AFTER_DLC", "L'échéance doit tomber avant la date limite de consommation.");
}

/* ───────────── Publication et modification ───────────── */

export async function createHelp(c: Ctx, body: CreateHelpBody): Promise<{ id: string; status: "open" | "pending_review"; review: string[] }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const [{ n }] = (await tx.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM help_post h JOIN interaction i ON i.id = h.interaction_id
      WHERE i.initiator_id = ${c.actor.accountId} AND h.status IN ('open', 'pending_review')`)) as unknown as [{ n: number }];
    if (n >= HELP_MAX_OPEN)
      throw new AppError(409, "HELP_LIMIT", `Vous avez déjà ${HELP_MAX_OPEN} annonces de dépannage ouvertes. Fermez-en une avant d'en publier une autre.`);

    const review = screen(`${body.product} ${body.description ?? ""}`);
    const rules = HELP_CATEGORY_RULES[body.category];
    const today = parisYmd(now);
    // La DLC n'est demandée que pour une offre ; elle doit être au moins égale au lendemain.
    const dlc = body.kind === "offer" && rules.dlc ? body.dlc! : body.kind === "offer" && body.dlc ? body.dlc : null;
    if (dlc && dlc <= today) throw new AppError(422, "DLC_PAST", "La date limite de consommation doit être au plus tôt demain.");
    let deadlineDay = body.deadline ?? addDaysYmd(today, HELP_DEFAULT_DAYS);
    // Sans échéance choisie, l'annonce s'arrête la veille de la DLC si elle tombe avant.
    if (!body.deadline && dlc && deadlineDay >= dlc) deadlineDay = addDaysYmd(dlc, -1);
    checkDays(today, deadlineDay, dlc, today);

    const productKey = normalizeText(body.product).trim();
    const candidates = await tx.execute<{ id: string; product: string }>(sql`
      SELECT h.interaction_id AS id, h.product FROM help_post h JOIN interaction i ON i.id = h.interaction_id
      WHERE i.initiator_id = ${c.actor.accountId} AND h.status IN ('open', 'pending_review')
        AND h.kind = ${body.kind} AND h.category = ${body.category}`);
    const dup = candidates.find((x) => normalizeText(x.product).trim() === productKey);
    if (dup) throw new AppError(409, "HELP_DUPLICATE", "Vous avez déjà une annonce ouverte pour ce produit. Modifiez-la plutôt que d'en publier une autre.", { existingId: dup.id });

    const commune = await findCommuneByPostalCode(tx, body.postalCode, body.communeInsee);
    if (!commune) throw new AppError(422, "COMMUNE_NOT_FOUND", "Commune introuvable pour ce code postal.");
    const status = rules.review ? ("pending_review" as const) : ("open" as const);
    const [i] = await tx
      .insert(interaction)
      .values({
        service: "help",
        initiatorId: c.actor.accountId,
        communeInsee: commune.insee,
        lat: commune.lat,
        lon: commune.lon,
        deadlineAt: helpDeadlineAt(deadlineDay, dlc),
        publishedAt: status === "open" ? now : null,
        createdAt: now,
      })
      .returning({ id: interaction.id });
    const id = i!.id;
    await tx.insert(helpPost).values({
      interactionId: id,
      kind: body.kind,
      status,
      category: body.category,
      product: body.product,
      quantity: body.quantity,
      unit: body.unit,
      description: body.description || null,
      dlc,
      sealed: body.kind === "offer" && body.sealed === true,
      urgent: body.kind === "request" && body.urgent,
      deadlineDay,
      reviewWords: review.length ? review : null,
      warningVersion: HELP_WARNING_VERSION,
      warningAcceptedAt: now,
    });
    await helpAudit(tx, c, id, "publish", null, { status, kind: body.kind, category: body.category, review });
    if (status === "pending_review" || review.length)
      await notify(tx, await crcAccounts(tx), "crc_help_review", { interactionId: id, payload: { kind: body.kind, product: body.product, words: review, pending: status === "pending_review" } });
    if (status === "open" && body.kind === "request" && body.urgent) await alertNearby(tx, id, c.actor.accountId, body.product, now);
    return { id, status, review };
  });
}

/** Demande urgente : alerte de proximité aux membres qui l'ont activée (au plus 3 par jour, tous services). */
export async function alertNearby(tx: Tx, id: string, initiatorId: string, product: string, now: Date) {
  const recipients = await urgentRecipients(tx, id, initiatorId, "help", "help_urgent_nearby", now);
  await notify(tx, recipients, "help_urgent_nearby", { interactionId: id, payload: { kind: "request", product }, dedupe: (a) => `help:urgent:${id}:${a}` });
}

/** Texte et quantité : tant que l'annonce n'est pas fermée. Un nouveau mot à vérifier la renvoie dans la file du CRC. */
export async function updateHelp(c: Ctx, id: string, body: UpdateHelpBody): Promise<{ review: string[] }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const { help } = await forAction(tx, c, id, "edit", now);
    const product = body.product ?? help.product;
    const description = body.description !== undefined ? body.description || null : help.description;
    const review = screen(`${product} ${description ?? ""}`);
    const known = new Set(help.reviewedAt ? [] : (help.reviewWords ?? []));
    const fresh = review.filter((w) => !known.has(w));
    const before = { product: help.product, quantity: help.quantity, unit: help.unit, description: help.description };
    await tx
      .update(helpPost)
      .set({
        product,
        description,
        ...(body.quantity !== undefined ? { quantity: body.quantity } : {}),
        ...(body.unit !== undefined ? { unit: body.unit } : {}),
        ...(fresh.length ? { reviewWords: review, reviewedAt: null, reviewedBy: null } : {}),
      })
      .where(eq(helpPost.interactionId, id));
    await tx.update(interaction).set({ version: sql`${interaction.version} + 1` }).where(eq(interaction.id, id));
    await helpAudit(tx, c, id, "update", before, body);
    if (fresh.length && help.status === "open")
      await notify(tx, await crcAccounts(tx), "crc_help_review", { interactionId: id, payload: { kind: help.kind, product, words: fresh, pending: false } });
    return { review };
  });
}

/** Prolongation unique, dans la limite de 30 jours depuis la publication et de la DLC. */
export async function extendHelp(c: Ctx, id: string, deadline: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { help } = await forAction(tx, c, id, "extend", now);
    if (deadline <= help.deadlineDay) throw new AppError(422, "DEADLINE_NOT_LATER", "Choisissez un jour après l'échéance actuelle.");
    checkDays(parisYmd(now), deadline, help.dlc, parisYmd(help.publishedAt ?? help.createdAt));
    await tx.update(helpPost).set({ deadlineDay: deadline, extendedAt: now }).where(eq(helpPost.interactionId, id));
    await tx.update(interaction).set({ deadlineAt: helpDeadlineAt(deadline, help.dlc) }).where(eq(interaction.id, id));
    await helpAudit(tx, c, id, "extend", { deadline: help.deadlineDay }, { deadline });
  });
}

/* ───────────── Réponses ───────────── */

export async function respondHelp(c: Ctx, id: string, body: HelpResponseBody): Promise<{ responseId: string }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const { help } = await forAction(tx, c, id, "respond", now);
    const [p] = await tx
      .insert(participation)
      .values({ interactionId: id, accountId: c.actor.accountId, status: "interested", joinedAt: now })
      .returning({ id: participation.id });
    const responseId = p!.id;
    await tx.insert(helpResponse).values({ participationId: responseId, message: body.message, quantity: body.quantity ?? null, updatedAt: now });
    await ensurePrivateConversation(tx, id, responseId);
    if (!help.firstResponseAt) await tx.update(helpPost).set({ firstResponseAt: now }).where(eq(helpPost.interactionId, id));
    await helpAudit(tx, c, id, "respond", null, { responseId });
    await notify(tx, [help.initiatorId], "help_response", { interactionId: id, payload: payloadOf(help) });
    return { responseId };
  });
}

export async function editHelpResponse(c: Ctx, id: string, body: HelpResponseBody): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { v } = await forAction(tx, c, id, "edit_response", now);
    await tx
      .update(helpResponse)
      .set({ message: body.message, quantity: body.quantity ?? null, updatedAt: now })
      .where(eq(helpResponse.participationId, v.my!.participationId));
    await helpAudit(tx, c, id, "edit_response", null, { responseId: v.my!.participationId });
  });
}

export async function withdrawHelpResponse(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { v } = await forAction(tx, c, id, "withdraw_response", now);
    const mine = v.my!;
    await endHelpResponse(tx, mine.participationId, "withdrawn", "withdrawn", now);
    if (mine.status === "retained") await postHelpSystemMessage(tx, id, mine.participationId, "Ce membre a retiré sa réponse. La conversation est en lecture seule.", now);
    await helpAudit(tx, c, id, "withdraw_response", { response: mine.status }, { response: "withdrawn" });
  });
}

/* ───────────── Sélection ───────────── */

/** Retenir ne change pas l'état : l'annonce reste ouverte (« échange en cours ») et accepte d'autres réponses en secours. */
export async function retainHelpResponse(c: Ctx, id: string, responseId: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { help } = await forAction(tx, c, id, "retain_response", now);
    const r = await helpResponseById(tx, id, responseId);
    if (!r || r.status !== "sent") throw new AppError(409, "RESPONSE_STATE", "Cette réponse ne peut pas être retenue.");
    await tx.update(helpResponse).set({ status: "retained", retainedAt: now, updatedAt: now }).where(eq(helpResponse.participationId, responseId));
    await postHelpSystemMessage(tx, id, responseId, "Réponse retenue. Convenez ici du lieu et du moment de la remise. L'application ne gère ni prix ni paiement.", now);
    await helpAudit(tx, c, id, "retain", null, { responseId });
    await notify(tx, [r.accountId], "help_retained", { interactionId: id, payload: payloadOf(help) });
  });
}

export async function unretainHelpResponse(c: Ctx, id: string, responseId: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { help } = await forAction(tx, c, id, "unretain_response", now);
    const r = await helpResponseById(tx, id, responseId);
    if (!r || r.status !== "retained") throw new AppError(409, "RESPONSE_STATE", "Cette réponse n'est pas retenue.");
    await tx.update(helpResponse).set({ status: "sent", retainedAt: null, updatedAt: now }).where(eq(helpResponse.participationId, responseId));
    await postHelpSystemMessage(tx, id, responseId, "La sélection a été levée : l'échange n'a pas abouti pour le moment.", now);
    await helpAudit(tx, c, id, "unretain", null, { responseId });
    await notify(tx, [r.accountId], "help_retained", { interactionId: id, payload: payloadOf(help, { unretained: true }) });
  });
}

/* ───────────── Fermeture ───────────── */

/**
 * Ferme l'annonce. Les réponses retenues gardent leur statut (conversation ouverte 30 jours) ; les autres réponses
 * actives deviennent « non retenues ». Les répondants reçoivent un message neutre.
 */
export async function closeHelp(tx: Tx, help: HelpRow, reason: HelpCloseReason, now: Date, note: string | null = null) {
  const active = await activeHelpResponses(tx, help.interactionId);
  const others = active.filter((r) => r.status !== "retained");
  for (const r of others) await endHelpResponse(tx, r.participationId, "not_retained", reason, now);
  await tx.update(helpPost).set({ status: "closed", closeReason: reason, closeNote: note }).where(eq(helpPost.interactionId, help.interactionId));
  await tx.update(interaction).set({ closedAt: now }).where(eq(interaction.id, help.interactionId));
  // Les photos disparaissent dès que l'offre est passée.
  await purgeHelpPhotos(tx, help.interactionId, now);
  const before = help.status;
  help.status = "closed";
  help.closeReason = reason;
  help.closedAt = now;
  await notify(tx, active.map((r) => r.accountId), "help_closed", { interactionId: help.interactionId, payload: payloadOf(help, { reason }) });
  return { before, active };
}

/** « C'est réglé » : résolue s'il y a au moins une réponse retenue, sinon « résolue hors application ». */
export async function resolveHelp(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { help } = await forAction(tx, c, id, "resolve", now);
    const retained = (await activeHelpResponses(tx, id)).filter((r) => r.status === "retained");
    const reason: HelpCloseReason = retained.length ? "resolved" : "resolved_outside";
    await closeHelp(tx, help, reason, now);
    await helpAudit(tx, c, id, "resolve", { status: "open" }, { status: "closed", reason, retained: retained.length });
  });
}

export async function cancelHelp(c: Ctx, id: string, reason: HelpCancelReason, note?: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { help } = await forAction(tx, c, id, "cancel", now);
    const label = HELP_CANCEL_REASON_LABELS[reason] + (note ? ` : ${note}` : "");
    const { before } = await closeHelp(tx, help, "cancelled", now, label);
    await helpAudit(tx, c, id, "cancel", { status: before }, { status: "closed", reason: "cancelled" }, label);
  });
}

/* ───────────── Modération (service client) ───────────── */

/**
 * File du CRC : annonces « Autre » en attente, et annonces ouvertes contenant un mot à vérifier.
 * approve : publie (ou marque vérifiée) ; refuse : ferme une annonce en attente ; remove : retire une annonce ouverte.
 */
export async function moderateHelp(c: Ctx, id: string, decision: "approve" | "refuse" | "remove", reason?: string): Promise<void> {
  const now = c.now ?? new Date();
  if (decision !== "approve" && !reason) throw new AppError(422, "REASON_REQUIRED", "Le motif est obligatoire.");
  await c.db.transaction(async (tx) => {
    const help = await loadHelpForUpdate(tx, id);
    if (!help) throw helpNotFound();
    const before = { status: help.status, reviewWords: help.reviewWords, reviewedAt: help.reviewedAt };
    if (decision === "approve") {
      if (help.status === "closed") throw new AppError(409, "INVALID_STATE", "L'annonce est déjà fermée.");
      const wasPending = help.status === "pending_review";
      await tx.update(helpPost).set({ status: "open", reviewedAt: now, reviewedBy: c.actor.accountId }).where(eq(helpPost.interactionId, id));
      if (wasPending) {
        await tx.update(interaction).set({ publishedAt: now }).where(eq(interaction.id, id));
        await notify(tx, [help.initiatorId], "help_moderation", { interactionId: id, payload: payloadOf(help, { decision: "approved" }) });
        if (help.kind === "request" && help.urgent) await alertNearby(tx, id, help.initiatorId, help.product, now);
      }
    } else if (decision === "refuse") {
      if (help.status !== "pending_review") throw new AppError(409, "INVALID_STATE", "Seule une annonce en attente peut être refusée.");
      await tx.update(helpPost).set({ reviewedAt: now, reviewedBy: c.actor.accountId }).where(eq(helpPost.interactionId, id));
      await closeHelp(tx, help, "removed", now, reason!);
      await recordDecision(tx, { kind: "help_refused", subjectId: help.initiatorId, entityType: "interaction", entityId: id, interactionId: id, reason: reason!, decidedBy: c.actor.accountId, now });
      await notify(tx, [help.initiatorId], "help_moderation", { interactionId: id, payload: payloadOf(help, { decision: "refused", reason }) });
    } else {
      if (help.status !== "open") throw new AppError(409, "INVALID_STATE", "Seule une annonce ouverte peut être retirée.");
      await tx.update(helpPost).set({ reviewedAt: now, reviewedBy: c.actor.accountId }).where(eq(helpPost.interactionId, id));
      await closeHelp(tx, help, "removed", now, reason!);
      await recordDecision(tx, { kind: "help_removed", subjectId: help.initiatorId, entityType: "interaction", entityId: id, interactionId: id, reason: reason!, decidedBy: c.actor.accountId, now });
      await notify(tx, [help.initiatorId], "help_moderation", { interactionId: id, payload: payloadOf(help, { decision: "removed", reason }) });
    }
    await helpAudit(tx, c, id, `moderation_${decision}`, before, { decision }, reason ?? null);
  });
}

/** Utilisé par le balayage : annonces dont l'échéance (ou la DLC) est atteinte. */
export async function expireHelp(tx: Tx, id: string, now: Date): Promise<boolean> {
  const help = await loadHelpForUpdate(tx, id);
  if (!help || help.status !== "open" || help.deadlineAt.getTime() > now.getTime()) return false;
  await closeHelp(tx, help, "expired", now);
  await helpAudit(tx, null, id, "expire", { status: "open" }, { status: "closed", reason: "expired" });
  await notify(tx, [help.initiatorId], "help_expired", { interactionId: id, payload: payloadOf(help) });
  return true;
}

