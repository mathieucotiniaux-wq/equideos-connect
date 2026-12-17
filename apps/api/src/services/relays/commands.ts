/**
 * Actions de Trouver un relais. Chacune : transaction, demande verrouillée, vérification par la machine à états,
 * changement, journal et notifications. Si une vérification échoue, rien n'est écrit.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  RELAY_CONFIRM_HOURS,
  RELAY_EXCLUDED_HINTS,
  RELAY_MAX_OPEN,
  RELAY_URGENT_ALERTS_PER_DAY,
  RELAY_URGENT_HOURS,
  RELAY_WARNING_VERSION,
  parisYmd,
  startOfParisDay,
  type CreateRelayBody,
  type RelayResponseBody,
  type UpdateRelayBody,
} from "@equideos/shared";
import { interaction, lateCancellation, participation, relayRequest, relayResponse, relaySlot } from "../../db/schema";
import type { Tx } from "../../db/client";
import { AppError } from "../../lib/errors";
import { crcAccounts, notify } from "../notify";
import { findCommuneByPostalCode } from "../zones";
import {
  activeResponses,
  activeSlots,
  allResponses,
  assertRelayCan,
  canViewRelay,
  endResponse,
  isLate,
  loadRelayForUpdate,
  loadRelayViewer,
  parseSlots,
  relayAudit,
  relayContext,
  responseById,
  reviveResponse,
  syncOpenStatus,
  type Ctx,
  type RelayRow,
  type RelayViewer,
} from "./core";
import { ensurePrivateConversation, postPrivateSystemMessage } from "./conversation";
import type { RelayAction } from "@equideos/shared";

const HOUR = 3_600_000;
const relayNotFound = () => new AppError(404, "NOT_FOUND", "Cette demande de relais n'existe pas ou n'est plus visible.");

/** Charge la demande verrouillée, vérifie qu'elle est visible et que l'action est permise. */
async function forAction(tx: Tx, c: Ctx, id: string, action: RelayAction, now: Date): Promise<{ relay: RelayRow; v: RelayViewer }> {
  const relay = await loadRelayForUpdate(tx, id);
  if (!relay) throw relayNotFound();
  const v = await loadRelayViewer(tx, relay, c.actor);
  if (!canViewRelay(relay, v, now)) throw relayNotFound();
  assertRelayCan(action, relayContext(relay, v, now));
  return { relay, v };
}

const payloadOf = (relay: RelayRow, extra: Record<string, unknown> = {}) => ({ firstSlotAt: relay.firstSlotAt.toISOString(), ...extra });

/** Avertissements non bloquants : le texte évoque un acte exclu du service (soin, transport, monte…). */
export function exclusionWarnings(text: string): string[] {
  const t = text.toLowerCase();
  return RELAY_EXCLUDED_HINTS.filter((w) => t.includes(w));
}

async function resolveCommune(tx: Tx, postalCode: string, insee?: string) {
  const c = await findCommuneByPostalCode(tx, postalCode, insee);
  if (!c) throw new AppError(422, "COMMUNE_NOT_FOUND", "Commune introuvable pour ce code postal.");
  return c;
}

/* ───────────── Publication et modification ───────────── */

export async function createRelay(c: Ctx, body: CreateRelayBody): Promise<{ id: string; warnings: string[] }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const [{ n }] = (await tx.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM relay_request r JOIN interaction i ON i.id = r.interaction_id
      WHERE i.initiator_id = ${c.actor.accountId} AND r.status IN ('published', 'responses_received', 'selected', 'confirmed')`)) as unknown as [{ n: number }];
    if (n >= RELAY_MAX_OPEN)
      throw new AppError(409, "RELAY_LIMIT", `Vous avez déjà ${RELAY_MAX_OPEN} demandes de relais en cours. Clôturez-en une avant d'en publier une autre.`);
    const commune = await resolveCommune(tx, body.postalCode, body.communeInsee);
    const slots = parseSlots(body.slots, now);
    const [i] = await tx
      .insert(interaction)
      .values({
        service: "relay",
        initiatorId: c.actor.accountId,
        communeInsee: commune.insee,
        lat: commune.lat,
        lon: commune.lon,
        deadlineAt: slots[slots.length - 1]!.endsAt,
        publishedAt: now,
        createdAt: now,
      })
      .returning({ id: interaction.id });
    const id = i!.id;
    await tx.insert(relayRequest).values({
      interactionId: id,
      tasks: body.tasks,
      description: body.description,
      horseCount: body.horseCount,
      experience: body.experience,
      constraints: body.constraints || null,
      firstSlotAt: slots[0]!.startsAt,
      warningVersion: RELAY_WARNING_VERSION,
      warningAcceptedAt: now,
    });
    await tx.insert(relaySlot).values(slots.map((s) => ({ interactionId: id, ...s })));
    await relayAudit(tx, c, id, "publish", null, { status: "published", slots: slots.length, commune: commune.insee });

    // Besoin urgent : alerte de proximité aux membres qui l'ont activée, dans leur rayon, au plus 3 par jour.
    if (slots[0]!.startsAt.getTime() - now.getTime() < RELAY_URGENT_HOURS * HOUR) {
      const dayStart = startOfParisDay(parisYmd(now));
      const recipients = await tx.execute<{ id: string }>(sql`
        SELECT p.account_id AS id FROM profile p
        JOIN account a ON a.id = p.account_id AND a.status = 'validated'
        JOIN interaction i ON i.id = ${id}
        JOIN notification_preference np ON np.account_id = p.account_id AND np.service = 'relay'
          AND np.event = 'relay_urgent_nearby' AND (np.push OR np.email)
        WHERE p.account_id <> ${c.actor.accountId}
          AND ST_DWithin(p.approx_point, i.approx_point, p.radius_km * 1000)
          AND NOT EXISTS (SELECT 1 FROM block b WHERE (b.blocker_id = p.account_id AND b.blocked_id = ${c.actor.accountId})
                                                 OR (b.blocker_id = ${c.actor.accountId} AND b.blocked_id = p.account_id))
          AND (SELECT count(*) FROM notification n WHERE n.account_id = p.account_id AND n.event = 'relay_urgent_nearby'
                 AND n.created_at >= ${dayStart.toISOString()}::timestamptz) < ${RELAY_URGENT_ALERTS_PER_DAY}`);
      await notify(
        tx,
        recipients.map((r) => r.id),
        "relay_urgent_nearby",
        { interactionId: id, payload: { firstSlotAt: slots[0]!.startsAt.toISOString() }, dedupe: (a) => `relay:urgent:${id}:${a}` },
      );
    }
    return { id, warnings: exclusionWarnings(`${body.description} ${body.constraints ?? ""}`) };
  });
}

const KEY_FIELDS = ["postalCode", "communeInsee", "tasks", "horseCount", "slots"] as const;

/**
 * Description, contraintes et expérience : à tout moment avant la clôture, sans prévenir personne.
 * Créneaux, commune, nombre de chevaux et types : seulement tant que personne n'est retenu ; chaque candidat est prévenu
 * et sa réponse passe « à revoir ».
 */
export async function updateRelay(c: Ctx, id: string, body: UpdateRelayBody): Promise<{ warnings: string[] }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const keyChange = KEY_FIELDS.some((k) => body[k] !== undefined);
    const { relay } = await forAction(tx, c, id, keyChange ? "edit_key_fields" : "edit_details", now);
    const before = { description: relay.description, constraints: relay.constraints, experience: relay.experience };
    const set: Partial<typeof relayRequest.$inferInsert> = {};
    if (body.description !== undefined) set.description = body.description;
    if (body.constraints !== undefined) set.constraints = body.constraints || null;
    if (body.experience !== undefined) set.experience = body.experience;
    if (body.tasks !== undefined) set.tasks = body.tasks;
    if (body.horseCount !== undefined) set.horseCount = body.horseCount;
    if (body.slots !== undefined) {
      const slots = parseSlots(body.slots, now);
      await tx.update(relaySlot).set({ removedAt: now }).where(and(eq(relaySlot.interactionId, id), isNull(relaySlot.removedAt)));
      await tx.insert(relaySlot).values(slots.map((s) => ({ interactionId: id, ...s })));
      set.firstSlotAt = slots[0]!.startsAt;
      await tx.update(interaction).set({ deadlineAt: slots[slots.length - 1]!.endsAt }).where(eq(interaction.id, id));
    }
    if (body.postalCode !== undefined) {
      const commune = await resolveCommune(tx, body.postalCode, body.communeInsee);
      await tx.update(interaction).set({ communeInsee: commune.insee, lat: commune.lat, lon: commune.lon }).where(eq(interaction.id, id));
    }
    if (Object.keys(set).length) await tx.update(relayRequest).set(set).where(eq(relayRequest.interactionId, id));
    await tx.update(interaction).set({ version: sql`${interaction.version} + 1` }).where(eq(interaction.id, id));
    await relayAudit(tx, c, id, keyChange ? "update_key_fields" : "update", before, body);
    if (keyChange) {
      const active = await activeResponses(tx, id);
      if (active.length) {
        // Les créneaux ont pu changer : la réponse couvre de nouveau « tous les créneaux » jusqu'à ce que le candidat la revoie.
        await tx
          .update(relayResponse)
          .set({ needsReview: true, ...(body.slots !== undefined ? { slotIds: null } : {}), updatedAt: now })
          .where(inArray(relayResponse.participationId, active.map((r) => r.participationId)));
        const fresh = (await loadRelayForUpdate(tx, id))!;
        await notify(tx, active.map((r) => r.accountId), "relay_changed", { interactionId: id, payload: payloadOf(fresh) });
      }
    }
    return { warnings: exclusionWarnings(`${body.description ?? relay.description} ${body.constraints ?? relay.constraints ?? ""}`) };
  });
}

/* ───────────── Réponses des candidats ───────────── */

async function checkSlotIds(tx: Tx, relayId: string, slotIds: string[] | undefined): Promise<string[] | null> {
  if (!slotIds) return null;
  const valid = new Set((await activeSlots(tx, relayId)).map((s) => s.id));
  const unique = [...new Set(slotIds)];
  if (unique.some((s) => !valid.has(s))) throw new AppError(422, "SLOT_UNKNOWN", "Un des créneaux choisis n'existe plus. Actualisez la demande.");
  return unique.length === valid.size ? null : unique;
}

export async function respond(c: Ctx, id: string, body: RelayResponseBody): Promise<{ responseId: string }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const { relay } = await forAction(tx, c, id, "respond", now);
    const slotIds = await checkSlotIds(tx, id, body.slotIds);
    const [p] = await tx
      .insert(participation)
      .values({ interactionId: id, accountId: c.actor.accountId, status: "interested", joinedAt: now })
      .returning({ id: participation.id });
    const responseId = p!.id;
    await tx.insert(relayResponse).values({ participationId: responseId, message: body.message, slotIds, updatedAt: now });
    await ensurePrivateConversation(tx, id, responseId);
    if (!relay.firstResponseAt) await tx.update(relayRequest).set({ firstResponseAt: now }).where(eq(relayRequest.interactionId, id));
    await syncOpenStatus(tx, relay);
    await relayAudit(tx, c, id, "respond", null, { responseId, slots: slotIds?.length ?? "all" });
    await notify(tx, [relay.initiatorId], "relay_response", { interactionId: id, payload: payloadOf(relay) });
    return { responseId };
  });
}

export async function editResponse(c: Ctx, id: string, body: RelayResponseBody): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { v } = await forAction(tx, c, id, "edit_response", now);
    const slotIds = await checkSlotIds(tx, id, body.slotIds);
    await tx
      .update(relayResponse)
      .set({ message: body.message, slotIds, needsReview: false, updatedAt: now })
      .where(eq(relayResponse.participationId, v.my!.participationId));
    await relayAudit(tx, c, id, "edit_response", null, { responseId: v.my!.participationId });
  });
}

/** Le candidat retire sa réponse (ou décline après avoir été retenu) : la demande repasse en Réponses reçues ou Publiée. */
async function leave(c: Ctx, id: string, action: "withdraw_response" | "decline"): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { relay, v } = await forAction(tx, c, id, action, now);
    const wasSelected = v.my!.status === "selected";
    await endResponse(tx, v.my!.participationId, "withdrawn", action === "decline" ? "declined" : "withdrawn", now);
    if (wasSelected) {
      await tx
        .update(relayRequest)
        .set({ status: "responses_received", selectedParticipationId: null, selectedAt: null, confirmDeadlineAt: null })
        .where(eq(relayRequest.interactionId, id));
      relay.status = "responses_received";
      await notify(tx, [relay.initiatorId], "relay_declined", { interactionId: id, payload: payloadOf(relay) });
    }
    await syncOpenStatus(tx, relay);
    await relayAudit(tx, c, id, action, { response: v.my!.status }, { response: "withdrawn", status: relay.status });
  });
}
export const withdrawResponse = (c: Ctx, id: string) => leave(c, id, "withdraw_response");
export const decline = (c: Ctx, id: string) => leave(c, id, "decline");

/* ───────────── Sélection et confirmation ───────────── */

export async function selectResponse(c: Ctx, id: string, responseId: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { relay } = await forAction(tx, c, id, "select_response", now);
    const r = await responseById(tx, id, responseId);
    if (!r || r.status !== "sent") throw new AppError(409, "RESPONSE_STATE", "Cette réponse ne peut pas être retenue.");
    const deadline = new Date(Math.min(now.getTime() + RELAY_CONFIRM_HOURS * HOUR, relay.firstSlotAt.getTime()));
    if (deadline.getTime() <= now.getTime())
      throw new AppError(409, "TOO_LATE_TO_SELECT", "Le premier créneau a commencé : le candidat n'aurait plus le temps de confirmer. Modifiez les créneaux.");
    await tx.update(relayResponse).set({ status: "selected", selectedAt: now, updatedAt: now }).where(eq(relayResponse.participationId, responseId));
    await tx
      .update(relayRequest)
      .set({ status: "selected", selectedParticipationId: responseId, selectedAt: now, confirmDeadlineAt: deadline })
      .where(eq(relayRequest.interactionId, id));
    await relayAudit(tx, c, id, "select", { status: relay.status }, { status: "selected", responseId, confirmBefore: deadline.toISOString() });
    await notify(tx, [r.accountId], "relay_selected", { interactionId: id, payload: payloadOf(relay, { confirmBefore: deadline.toISOString() }) });
  });
}

export async function unselectResponse(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { relay } = await forAction(tx, c, id, "unselect_response", now);
    await reopenSelection(tx, relay, now);
    await relayAudit(tx, c, id, "unselect", { status: "selected" }, { status: "responses_received" });
  });
}

/** Relais retenu → Réponses reçues : la réponse retenue redevient « envoyée » (utilisé aussi quand le délai expire). */
export async function reopenSelection(tx: Tx, relay: RelayRow, now: Date, opts: { timeout?: boolean } = {}) {
  const selected = relay.selectedParticipationId ? await responseById(tx, relay.interactionId, relay.selectedParticipationId) : null;
  if (selected && selected.status === "selected")
    await tx.update(relayResponse).set({ status: "sent", selectedAt: null, updatedAt: now }).where(eq(relayResponse.participationId, selected.participationId));
  await tx
    .update(relayRequest)
    .set({ status: "responses_received", selectedParticipationId: null, selectedAt: null, confirmDeadlineAt: null })
    .where(eq(relayRequest.interactionId, relay.interactionId));
  relay.status = "responses_received";
  await syncOpenStatus(tx, relay);
  if (selected) await notify(tx, [selected.accountId], "relay_not_retained", { interactionId: relay.interactionId, payload: payloadOf(relay, { unselected: true }) });
  if (opts.timeout) await notify(tx, [relay.initiatorId], "relay_declined", { interactionId: relay.interactionId, payload: payloadOf(relay, { timeout: true }) });
}

export async function confirm(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { relay, v } = await forAction(tx, c, id, "confirm", now);
    if (relay.confirmDeadlineAt && now.getTime() > relay.confirmDeadlineAt.getTime())
      throw new AppError(409, "CONFIRM_EXPIRED", "Le délai de confirmation est dépassé.");
    const mine = v.my!.participationId;
    await tx.update(relayResponse).set({ status: "confirmed", confirmedAt: now, updatedAt: now }).where(eq(relayResponse.participationId, mine));
    await tx.update(relayRequest).set({ status: "confirmed", confirmedAt: now, confirmDeadlineAt: null }).where(eq(relayRequest.interactionId, id));
    // Les autres candidats ne sont pas retenus ; le message ne dit jamais qui l'a été.
    const others = (await activeResponses(tx, id)).filter((r) => r.participationId !== mine);
    for (const o of others) await endResponse(tx, o.participationId, "not_retained", "other_confirmed", now);
    await postPrivateSystemMessage(
      tx,
      id,
      mine,
      "Relais confirmé. Vous pouvez maintenant échanger ici l'adresse exacte et les consignes d'accès. Prudence : ne les donnez qu'à votre relais confirmé, jamais ailleurs.",
      now,
    );
    await relayAudit(tx, c, id, "confirm", { status: "selected" }, { status: "confirmed", responseId: mine });
    await notify(tx, [relay.initiatorId], "relay_confirmed", { interactionId: id, payload: payloadOf(relay, { responseId: mine }) });
    await notify(tx, others.map((o) => o.accountId), "relay_not_retained", { interactionId: id, payload: payloadOf(relay) });
  });
}

/* ───────────── Après confirmation ───────────── */

async function recordLate(tx: Tx, accountId: string, relayId: string, kind: "initiator_cancel" | "relay_back_out", now: Date) {
  await tx.insert(lateCancellation).values({ accountId, interactionId: relayId, kind, createdAt: now });
}

/** Le relais confirmé se désiste (motif obligatoire) : la demande est rouverte, les autres candidats sont prévenus. */
export async function backOut(c: Ctx, id: string, reason: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { relay, v } = await forAction(tx, c, id, "back_out", now);
    const mine = v.my!.participationId;
    await endResponse(tx, mine, "backed_out", reason, now);
    const late = isLate(relay, now);
    if (late) await recordLate(tx, c.actor.accountId, id, "relay_back_out", now);
    const revived = (await allResponses(tx, id)).filter((r) => r.status === "not_retained" && r.endReason === "other_confirmed");
    for (const r of revived) await reviveResponse(tx, r.participationId, now);
    await tx
      .update(relayRequest)
      .set({ status: "responses_received", selectedParticipationId: null, selectedAt: null, confirmedAt: null })
      .where(eq(relayRequest.interactionId, id));
    relay.status = "responses_received";
    await syncOpenStatus(tx, relay);
    await postPrivateSystemMessage(tx, id, mine, "Le relais s'est désisté. Cette conversation est maintenant en lecture seule.", now);
    await relayAudit(tx, c, id, "back_out", { status: "confirmed" }, { status: relay.status, late }, reason);
    await notify(tx, [relay.initiatorId], "relay_backed_out", { interactionId: id, payload: payloadOf(relay, { reason }) });
    await notify(tx, revived.map((r) => r.accountId), "relay_reopened", { interactionId: id, payload: payloadOf(relay) });
  });
}

async function close(tx: Tx, relay: RelayRow, status: "done" | "cancelled" | "expired" | "closed_undeclared", now: Date, set: Partial<typeof relayRequest.$inferInsert> = {}) {
  await tx.update(relayRequest).set({ status, ...set }).where(eq(relayRequest.interactionId, relay.interactionId));
  await tx.update(interaction).set({ closedAt: now }).where(eq(interaction.id, relay.interactionId));
  relay.status = status;
  relay.closedAt = now;
}

/** L'initiateur annule (motif obligatoire). Tous les candidats et le relais sont prévenus. */
export async function cancelRelay(c: Ctx, id: string, reason: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { relay } = await forAction(tx, c, id, "cancel", now);
    const before = relay.status;
    const late = before === "confirmed" && isLate(relay, now);
    if (late) await recordLate(tx, c.actor.accountId, id, "initiator_cancel", now);
    const active = await activeResponses(tx, id);
    // La réponse du relais confirmé garde son statut : la conversation reste ouverte 30 jours pour se mettre d'accord.
    for (const r of active.filter((x) => x.status !== "confirmed")) await endResponse(tx, r.participationId, "not_retained", "cancelled", now);
    await close(tx, relay, "cancelled", now, { cancelReason: reason, confirmDeadlineAt: null });
    await relayAudit(tx, c, id, "cancel", { status: before }, { status: "cancelled", late }, reason);
    await notify(tx, active.map((r) => r.accountId), "relay_cancelled", { interactionId: id, payload: payloadOf(relay, { reason }) });
  });
}

export async function declareDone(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { relay } = await forAction(tx, c, id, "declare_done", now);
    const relayPerson = (await activeResponses(tx, id)).find((r) => r.status === "confirmed");
    await close(tx, relay, "done", now, { doneAt: now });
    await relayAudit(tx, c, id, "declare_done", { status: "confirmed" }, { status: "done" });
    if (relayPerson) await notify(tx, [relayPerson.accountId], "relay_done", { interactionId: id, payload: payloadOf(relay) });
  });
}

/** « Relais absent » : la demande est annulée avec ce motif ; un signalement est proposé à l'initiateur dans l'app. */
export async function reportAbsent(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { relay } = await forAction(tx, c, id, "report_absent", now);
    const relayPerson = (await activeResponses(tx, id)).find((r) => r.status === "confirmed");
    await close(tx, relay, "cancelled", now, { cancelReason: "Relais absent" });
    await relayAudit(tx, c, id, "report_absent", { status: "confirmed" }, { status: "cancelled" }, "Relais absent");
    if (relayPerson) await notify(tx, [relayPerson.accountId], "relay_cancelled", { interactionId: id, payload: payloadOf(relay, { reason: "relais déclaré absent par l'initiateur" }) });
  });
}

/** Le relais conteste une déclaration « Réalisée » (7 jours) : un dossier part au CRC. */
export async function contest(c: Ctx, id: string, reason: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { relay } = await forAction(tx, c, id, "contest", now);
    await tx.update(relayRequest).set({ contestedAt: now, contestReason: reason }).where(eq(relayRequest.interactionId, id));
    await relayAudit(tx, c, id, "contest", null, { contested: true }, reason);
    await notify(tx, await crcAccounts(tx), "crc_relay_contested", { interactionId: id, payload: payloadOf(relay, { reason }) });
  });
}

export { close as closeRelay };
