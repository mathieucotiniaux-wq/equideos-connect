/**
 * Actions d'Adopt my foal. Chacune : transaction, annonce verrouillée, vérification par la machine à états,
 * changement, journal et notifications. Si une vérification échoue, rien n'est écrit.
 *
 * Mise en relation : l'initiateur propose une réponse (une à la fois), le répondant accepte sous 12 h.
 * L'acceptation clôt l'annonce (« En relation ») ; la suite se passe dans la conversation privée.
 */
import { eq, sql } from "drizzle-orm";
import {
  FOAL_ALERT_RADIUS_KM,
  FOAL_CANCEL_REASON_LABELS,
  FOAL_KIND_LABELS,
  FOAL_MARE_MAX_DAYS,
  FOAL_MAX_OPEN_PER_KIND,
  FOAL_MAX_PHOTOS,
  FOAL_ORPHAN_MAX_AGE_DAYS,
  FOAL_WARNING_VERSION,
  addDaysYmd,
  checkFoalText,
  parisYmd,
  type CreateFoalBody,
  type FoalAction,
  type FoalCancelReason,
  type FoalStatus,
  type UpdateFoalBody,
} from "@equideos/shared";
import { foalPost, foalResponse, interaction, participation } from "../../db/schema";
import type { Tx } from "../../db/client";
import { AppError } from "../../lib/errors";
import { notify } from "../notify";
import { encodePhoto, insertPhoto, purgePhotos, removePhoto } from "../photos";
import { findCommuneByPostalCode } from "../zones";
import {
  activeFoalResponses,
  assertFoalCan,
  canViewFoal,
  endFoalResponse,
  extendedDeadline,
  foalAudit,
  foalContext,
  foalNotFound,
  foalResponseById,
  initialDeadline,
  loadFoalForUpdate,
  loadFoalViewer,
  type Ctx,
  type FoalRow,
  type FoalViewer,
} from "./core";
import { ensurePrivateConversation, postFoalSystemMessage } from "./conversation";
import { recordDecision } from "../moderation";
import { displayWord, foalBlockedMessage } from "@equideos/shared";

/** Charge l'annonce verrouillée, vérifie qu'elle est visible et que l'action est permise. */
async function forAction(tx: Tx, c: Ctx, id: string, action: FoalAction, now: Date): Promise<{ foal: FoalRow; v: FoalViewer }> {
  const foal = await loadFoalForUpdate(tx, id);
  if (!foal) throw foalNotFound();
  const v = await loadFoalViewer(tx, foal, c.actor);
  if (!canViewFoal(foal, v, now)) throw foalNotFound();
  const hasProposal = v.isInitiator ? (await activeFoalResponses(tx, id)).some((r) => r.status === "proposed") : false;
  assertFoalCan(action, foalContext(foal, v, hasProposal, now));
  return { foal, v };
}

const payloadOf = (foal: FoalRow, extra: Record<string, unknown> = {}) => ({ kind: foal.kind, label: FOAL_KIND_LABELS[foal.kind], ...extra });

/** Vente interdite : refus avec l'explication. */
function screen(text: string) {
  const blocked = checkFoalText(text);
  if (blocked.length)
    throw new AppError(422, "FOAL_FORBIDDEN", foalBlockedMessage(blocked), { words: blocked.map(displayWord) });
}

function checkEventDate(kind: CreateFoalBody["kind"], eventDate: string, today: string) {
  if (eventDate > today) throw new AppError(422, "DATE_FUTURE", "La date ne peut pas être dans le futur.");
  if (kind === "orphan" && eventDate < addDaysYmd(today, -FOAL_ORPHAN_MAX_AGE_DAYS))
    throw new AppError(422, "FOAL_TOO_OLD", `Le poulain doit avoir ${FOAL_ORPHAN_MAX_AGE_DAYS} jours au plus : au-delà, une jument l'adopte rarement.`);
  if (kind === "mare" && eventDate < addDaysYmd(today, -FOAL_MARE_MAX_DAYS))
    throw new AppError(422, "MARE_TOO_LATE", `La perte du poulain doit dater de ${FOAL_MARE_MAX_DAYS} jours au plus : au-delà, la jument risque d'être tarie.`);
}

/* ───────────── Publication et modification ───────────── */

export async function createFoal(c: Ctx, body: CreateFoalBody): Promise<{ id: string; alerted: number }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const [{ n }] = (await tx.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM foal_post f JOIN interaction i ON i.id = f.interaction_id
      WHERE i.initiator_id = ${c.actor.accountId} AND f.status = 'open' AND f.kind = ${body.kind}`)) as unknown as [{ n: number }];
    if (n >= FOAL_MAX_OPEN_PER_KIND)
      throw new AppError(409, "FOAL_LIMIT", `Vous avez déjà ${FOAL_MAX_OPEN_PER_KIND} annonces « ${FOAL_KIND_LABELS[body.kind]} » publiées. Clôturez-en une avant d'en publier une autre.`);
    screen(`${body.breed ?? ""} ${body.description} ${body.kind === "orphan" ? (body.feeding ?? "") : ""}`);
    checkEventDate(body.kind, body.eventDate, parisYmd(now));

    const commune = await findCommuneByPostalCode(tx, body.postalCode, body.communeInsee);
    if (!commune) throw new AppError(422, "COMMUNE_NOT_FOUND", "Commune introuvable pour ce code postal.");
    const [i] = await tx
      .insert(interaction)
      .values({
        service: "adopt_my_foal",
        initiatorId: c.actor.accountId,
        communeInsee: commune.insee,
        lat: commune.lat,
        lon: commune.lon,
        deadlineAt: initialDeadline(body.kind, body.eventDate, now),
        publishedAt: now,
        createdAt: now,
      })
      .returning({ id: interaction.id });
    const id = i!.id;
    await tx.insert(foalPost).values({
      interactionId: id,
      kind: body.kind,
      eventDate: body.eventDate,
      size: body.size,
      breed: body.breed || null,
      travel: body.travel,
      maxDistanceKm: body.maxDistanceKm,
      description: body.description,
      ...(body.kind === "orphan"
        ? { sex: body.sex, colostrum: body.colostrum, feeding: body.feeding || null, vetFollowed: body.vetFollowed }
        : { lactating: true, mareAge: body.mareAge, nursedBefore: body.nursedBefore, vaccinated: body.vaccinated, dewormed: body.dewormed }),
      warningVersion: FOAL_WARNING_VERSION,
      warningAcceptedAt: now,
    });
    await foalAudit(tx, c, id, "publish", null, { kind: body.kind });
    const alerted = await alertFoal(tx, id, body.kind, c.actor.accountId);
    return { id, alerted };
  });
}

/**
 * Alertes à la publication, dans un rayon de 200 km, même la nuit et hors du plafond des alertes urgentes.
 * Orphelin : membres « élevage » (sauf s'ils ont coupé l'alerte), membres qui l'ont activée, et auteurs d'une
 * annonce « Poulinière » publiée. Poulinière : auteurs d'une annonce « Poulain orphelin » publiée.
 */
export async function alertFoal(tx: Tx, id: string, kind: "orphan" | "mare", initiatorId: string): Promise<number> {
  const notBlocked = (col: ReturnType<typeof sql.raw>) => sql`
    NOT EXISTS (SELECT 1 FROM block b WHERE (b.blocker_id = ${col} AND b.blocked_id = ${initiatorId})
                                       OR (b.blocker_id = ${initiatorId} AND b.blocked_id = ${col}))`;
  const otherPosts = (otherKind: "orphan" | "mare") => sql`
    SELECT i2.initiator_id AS id FROM foal_post f2 JOIN interaction i2 ON i2.id = f2.interaction_id
    JOIN account a2 ON a2.id = i2.initiator_id AND a2.status = 'validated'
    JOIN interaction i ON i.id = ${id}
    WHERE f2.kind = ${otherKind} AND f2.status = 'open' AND i2.initiator_id <> ${initiatorId}
      AND ST_DWithin(i2.approx_point, i.approx_point, ${FOAL_ALERT_RADIUS_KM * 1000}) AND ${notBlocked(sql.raw("i2.initiator_id"))}`;
  if (kind === "mare") {
    const rows = await tx.execute<{ id: string }>(otherPosts("orphan"));
    return notify(tx, rows.map((r) => r.id), "foal_mare_nearby", { interactionId: id, payload: { kind }, dedupe: (a) => `foal:nearby:${id}:${a}` });
  }
  const rows = await tx.execute<{ id: string }>(sql`
    SELECT p.account_id AS id FROM profile p
    JOIN account a ON a.id = p.account_id AND a.status = 'validated'
    JOIN interaction i ON i.id = ${id}
    LEFT JOIN notification_preference np ON np.account_id = p.account_id AND np.service = 'adopt_my_foal' AND np.event = 'foal_orphan_nearby'
    WHERE p.account_id <> ${initiatorId}
      AND CASE WHEN np.account_id IS NULL THEN 'breeding' = ANY(p.activities) ELSE (np.push OR np.email) END
      AND ST_DWithin(p.approx_point, i.approx_point, coalesce(np.radius_km, ${FOAL_ALERT_RADIUS_KM}) * 1000)
      AND ${notBlocked(sql.raw("p.account_id"))}
    UNION
    ${otherPosts("mare")}`);
  return notify(tx, rows.map((r) => r.id), "foal_orphan_nearby", { interactionId: id, payload: { kind }, dedupe: (a) => `foal:nearby:${id}:${a}` });
}

export async function updateFoal(c: Ctx, id: string, body: UpdateFoalBody): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { foal } = await forAction(tx, c, id, "edit", now);
    const description = body.description ?? foal.description;
    const breed = body.breed !== undefined ? body.breed || null : foal.breed;
    const feeding = foal.kind === "orphan" && body.feeding !== undefined ? body.feeding || null : foal.feeding;
    screen(`${breed ?? ""} ${description} ${feeding ?? ""}`);
    const before = { description: foal.description, breed: foal.breed, travel: foal.travel, maxDistanceKm: foal.maxDistanceKm, feeding: foal.feeding };
    await tx
      .update(foalPost)
      .set({ description, breed, feeding, ...(body.travel ? { travel: body.travel } : {}), ...(body.maxDistanceKm !== undefined ? { maxDistanceKm: body.maxDistanceKm } : {}) })
      .where(eq(foalPost.interactionId, id));
    await tx.update(interaction).set({ version: sql`${interaction.version} + 1` }).where(eq(interaction.id, id));
    await foalAudit(tx, c, id, "update", before, body);
  });
}

/** Orphelin : 72 h de plus à partir de maintenant, tant que le poulain a moins de 30 jours. */
export async function extendFoal(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { foal } = await forAction(tx, c, id, "extend", now);
    const next = extendedDeadline(foal, now)!;
    await tx.update(foalPost).set({ extendedCount: foal.extendedCount + 1 }).where(eq(foalPost.interactionId, id));
    await tx.update(interaction).set({ deadlineAt: next }).where(eq(interaction.id, id));
    await foalAudit(tx, c, id, "extend", { deadlineAt: foal.deadlineAt }, { deadlineAt: next });
  });
}

/* ───────────── Photos (3 au plus, les deux sens) ───────────── */

export async function addFoalPhoto(c: Ctx, id: string, input: Buffer): Promise<{ photoId: string }> {
  const now = c.now ?? new Date();
  const out = await encodePhoto(input);
  return c.db.transaction(async (tx) => {
    const foal = await loadFoalForUpdate(tx, id);
    if (!foal || foal.initiatorId !== c.actor.accountId) throw foalNotFound();
    if (foal.status !== "open") throw new AppError(409, "INVALID_STATE", "L'annonce est close.");
    const photoId = await insertPhoto(tx, id, out, FOAL_MAX_PHOTOS, now);
    await foalAudit(tx, c, id, "photo_add", null, { photoId, bytes: out.data.length });
    return { photoId };
  });
}

export async function removeFoalPhoto(c: Ctx, id: string, photoId: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const foal = await loadFoalForUpdate(tx, id);
    if (!foal || foal.initiatorId !== c.actor.accountId) throw foalNotFound();
    await removePhoto(tx, id, photoId, now);
    await foalAudit(tx, c, id, "photo_remove", { photoId }, null);
  });
}

/* ───────────── Réponses ───────────── */

export async function respondFoal(c: Ctx, id: string, message: string): Promise<{ responseId: string }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const { foal } = await forAction(tx, c, id, "respond", now);
    screen(message);
    const [p] = await tx
      .insert(participation)
      .values({ interactionId: id, accountId: c.actor.accountId, status: "interested", joinedAt: now })
      .returning({ id: participation.id });
    const responseId = p!.id;
    await tx.insert(foalResponse).values({ participationId: responseId, message, updatedAt: now });
    await ensurePrivateConversation(tx, id, responseId);
    if (!foal.firstResponseAt) await tx.update(foalPost).set({ firstResponseAt: now }).where(eq(foalPost.interactionId, id));
    await foalAudit(tx, c, id, "respond", null, { responseId });
    await notify(tx, [foal.initiatorId], "foal_response", { interactionId: id, payload: payloadOf(foal) });
    return { responseId };
  });
}

export async function editFoalResponse(c: Ctx, id: string, message: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { v } = await forAction(tx, c, id, "edit_response", now);
    screen(message);
    await tx.update(foalResponse).set({ message, updatedAt: now }).where(eq(foalResponse.participationId, v.my!.participationId));
    await foalAudit(tx, c, id, "edit_response", null, { responseId: v.my!.participationId });
  });
}

export async function withdrawFoalResponse(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { foal, v } = await forAction(tx, c, id, "withdraw_response", now);
    const mine = v.my!;
    await endFoalResponse(tx, mine.participationId, "withdrawn", "withdrawn", now);
    if (mine.status === "proposed") {
      await postFoalSystemMessage(tx, id, mine.participationId, "Ce membre a retiré sa réponse. La conversation est en lecture seule.", now);
      await notify(tx, [foal.initiatorId], "foal_proposal_answer", { interactionId: id, payload: payloadOf(foal, { answer: "withdrawn" }) });
    }
    await foalAudit(tx, c, id, "withdraw_response", { response: mine.status }, { response: "withdrawn" });
  });
}

/* ───────────── Mise en relation ───────────── */

/** L'initiateur propose la mise en relation à un répondant ; les autres réponses restent en secours. */
export async function proposeFoal(c: Ctx, id: string, responseId: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { foal } = await forAction(tx, c, id, "propose", now);
    const r = await foalResponseById(tx, id, responseId);
    if (!r || r.status !== "sent") throw new AppError(409, "RESPONSE_STATE", "Cette réponse ne peut pas être proposée.");
    await tx.update(foalResponse).set({ status: "proposed", proposedAt: now, answeredAt: null, updatedAt: now }).where(eq(foalResponse.participationId, responseId));
    await postFoalSystemMessage(tx, id, responseId, "Mise en relation proposée. Acceptez-la sous 12 heures pour que l'annonce soit close et que vous poursuiviez ici.", now);
    await foalAudit(tx, c, id, "propose", null, { responseId });
    await notify(tx, [r.accountId], "foal_proposal", { interactionId: id, payload: payloadOf(foal) });
  });
}

export async function cancelFoalProposal(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { foal } = await forAction(tx, c, id, "cancel_proposal", now);
    const r = (await activeFoalResponses(tx, id)).find((x) => x.status === "proposed")!;
    await tx.update(foalResponse).set({ status: "sent", proposedAt: null, updatedAt: now }).where(eq(foalResponse.participationId, r.participationId));
    await postFoalSystemMessage(tx, id, r.participationId, "La proposition de mise en relation a été annulée.", now);
    await foalAudit(tx, c, id, "cancel_proposal", null, { responseId: r.participationId });
    await notify(tx, [r.accountId], "foal_proposal", { interactionId: id, payload: payloadOf(foal, { cancelled: true }) });
  });
}

/** Clôt l'annonce : les réponses actives restantes deviennent « non retenues », les photos sont effacées. */
async function closeFoal(tx: Tx, foal: FoalRow, status: Exclude<FoalStatus, "open">, now: Date, note: string | null, keep?: string) {
  const active = (await activeFoalResponses(tx, foal.interactionId)).filter((r) => r.participationId !== keep);
  for (const r of active) await endFoalResponse(tx, r.participationId, "not_retained", status, now);
  await tx
    .update(foalPost)
    .set({ status, closeNote: note, ...(status === "matched" ? { matchedResponseId: keep!, matchedAt: now } : {}) })
    .where(eq(foalPost.interactionId, foal.interactionId));
  await tx.update(interaction).set({ closedAt: now }).where(eq(interaction.id, foal.interactionId));
  await purgePhotos(tx, foal.interactionId, now);
  await notify(tx, active.map((r) => r.accountId), "foal_closed", { interactionId: foal.interactionId, payload: payloadOf(foal, { status }) });
  return active;
}

/** Le répondant accepte : « En relation », état final ; la conversation des deux propriétaires reste ouverte. */
export async function acceptFoalProposal(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { foal, v } = await forAction(tx, c, id, "accept_proposal", now);
    const mine = v.my!;
    await tx.update(foalResponse).set({ status: "matched", answeredAt: now, updatedAt: now }).where(eq(foalResponse.participationId, mine.participationId));
    await tx.update(participation).set({ status: "interested" }).where(eq(participation.id, mine.participationId));
    await closeFoal(tx, foal, "matched", now, null, mine.participationId);
    await postFoalSystemMessage(
      tx,
      id,
      mine.participationId,
      "Mise en relation faite. Convenez ici de la suite : transport, vétérinaire, papiers et éventuelle contrepartie se règlent entre vous, hors de l'application.",
      now,
    );
    await foalAudit(tx, c, id, "accept_proposal", { status: "open" }, { status: "matched", responseId: mine.participationId });
    await notify(tx, [foal.initiatorId], "foal_proposal_answer", { interactionId: id, payload: payloadOf(foal, { answer: "accepted" }) });
  });
}

export async function declineFoalProposal(c: Ctx, id: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { foal, v } = await forAction(tx, c, id, "decline_proposal", now);
    const mine = v.my!;
    await endFoalResponse(tx, mine.participationId, "declined", "declined", now);
    await tx.update(foalResponse).set({ answeredAt: now }).where(eq(foalResponse.participationId, mine.participationId));
    await postFoalSystemMessage(tx, id, mine.participationId, "La proposition a été déclinée. La conversation est en lecture seule.", now);
    await foalAudit(tx, c, id, "decline_proposal", null, { responseId: mine.participationId });
    await notify(tx, [foal.initiatorId], "foal_proposal_answer", { interactionId: id, payload: payloadOf(foal, { answer: "declined" }) });
  });
}

/* ───────────── Fermeture ───────────── */

export async function cancelFoal(c: Ctx, id: string, reason: FoalCancelReason, note?: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const { foal } = await forAction(tx, c, id, "cancel", now);
    const label = FOAL_CANCEL_REASON_LABELS[reason] + (note ? ` : ${note}` : "");
    await closeFoal(tx, foal, "cancelled", now, label);
    await foalAudit(tx, c, id, "cancel", { status: "open" }, { status: "cancelled" }, label);
  });
}

/** Retrait par le service client (annonce de vente, ou qui n'est pas un prêt de nourrice). Motif obligatoire. */
export async function removeFoal(c: Ctx, id: string, reason: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const foal = await loadFoalForUpdate(tx, id);
    if (!foal) throw foalNotFound();
    if (foal.status !== "open") throw new AppError(409, "INVALID_STATE", "Seule une annonce publiée peut être retirée.");
    await tx.update(foalPost).set({ removedBy: c.actor.accountId }).where(eq(foalPost.interactionId, id));
    await closeFoal(tx, foal, "removed", now, reason);
    await foalAudit(tx, c, id, "moderation_remove", { status: "open" }, { status: "removed" }, reason);
    await recordDecision(tx, { kind: "foal_removed", subjectId: foal.initiatorId, entityType: "interaction", entityId: id, interactionId: id, reason, decidedBy: c.actor.accountId, now });
    await notify(tx, [foal.initiatorId], "foal_moderation", { interactionId: id, payload: payloadOf(foal, { decision: "removed", reason }) });
  });
}

/** Balayage : annonce publiée dont l'échéance est atteinte. Une proposition en cours tombe avec elle. */
export async function expireFoal(tx: Tx, id: string, now: Date): Promise<boolean> {
  const foal = await loadFoalForUpdate(tx, id);
  if (!foal || foal.status !== "open" || foal.deadlineAt.getTime() > now.getTime()) return false;
  await closeFoal(tx, foal, "expired", now, null);
  await foalAudit(tx, null, id, "expire", { status: "open" }, { status: "expired" });
  await notify(tx, [foal.initiatorId], "foal_expired", { interactionId: id, payload: payloadOf(foal) });
  return true;
}

/** Balayage : proposition restée sans réponse 12 h, la réponse redevient « envoyée ». */
export async function expireFoalProposal(tx: Tx, id: string, responseId: string, before: Date, now: Date): Promise<boolean> {
  const foal = await loadFoalForUpdate(tx, id);
  if (!foal || foal.status !== "open") return false;
  const r = await foalResponseById(tx, id, responseId);
  if (!r || r.status !== "proposed" || !r.proposedAt || r.proposedAt.getTime() > before.getTime()) return false;
  await tx.update(foalResponse).set({ status: "sent", proposedAt: null, updatedAt: now }).where(eq(foalResponse.participationId, responseId));
  await postFoalSystemMessage(tx, id, responseId, "Sans réponse sous 12 heures, la proposition de mise en relation est tombée.", now);
  await foalAudit(tx, null, id, "proposal_timeout", { responseId }, null);
  await notify(tx, [foal.initiatorId], "foal_proposal_answer", { interactionId: id, payload: payloadOf(foal, { answer: "timeout" }) });
  return true;
}
