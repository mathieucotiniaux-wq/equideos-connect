/**
 * Cœur d'Adopt my foal : chargement verrouillé, réponse du demandeur, contexte pour la machine à états, visibilité
 * et échéance. Toute action passe par ici, dans une transaction.
 */
import { and, asc, desc, eq } from "drizzle-orm";
import {
  FOAL_ACTIVE_RESPONSES,
  FOAL_MARE_MAX_DAYS,
  FOAL_ORPHAN_HOURS,
  FOAL_ORPHAN_MAX_AGE_DAYS,
  addDaysYmd,
  endOfParisDay,
  foalDenyReason,
  type FoalAction,
  type FoalActionContext,
  type FoalKind,
  type FoalResponseStatus,
} from "@equideos/shared";
import { foalPost, foalResponse, interaction, participation } from "../../db/schema";
import type { Db, Tx } from "../../db/client";
import { AppError } from "../../lib/errors";
import { actorRole, type Actor } from "../actor";
import { audit } from "../audit";
import { isBlockedBetween } from "../group-orders/core";

export type FoalRow = typeof foalPost.$inferSelect & {
  initiatorId: string;
  deadlineAt: Date;
  publishedAt: Date | null;
  closedAt: Date | null;
  communeInsee: string;
  lat: number;
  lon: number;
  createdAt: Date;
};

async function selectFoal(tx: Tx | Db, id: string, lock: boolean): Promise<FoalRow | null> {
  const q = tx
    .select({
      f: foalPost,
      initiatorId: interaction.initiatorId,
      deadlineAt: interaction.deadlineAt,
      publishedAt: interaction.publishedAt,
      closedAt: interaction.closedAt,
      communeInsee: interaction.communeInsee,
      lat: interaction.lat,
      lon: interaction.lon,
      createdAt: interaction.createdAt,
    })
    .from(foalPost)
    .innerJoin(interaction, eq(interaction.id, foalPost.interactionId))
    .where(eq(foalPost.interactionId, id));
  const rows = lock ? await q.for("update", { of: foalPost }) : await q;
  const row = rows[0];
  if (!row) return null;
  const { f, ...rest } = row;
  return { ...f, ...rest };
}

export const loadFoal = (tx: Tx | Db, id: string) => selectFoal(tx, id, false);
export const loadFoalForUpdate = (tx: Tx, id: string) => selectFoal(tx, id, true);

export interface FoalResponseRow {
  participationId: string;
  accountId: string;
  status: FoalResponseStatus;
  message: string;
  createdAt: Date;
  updatedAt: Date;
  proposedAt: Date | null;
}

const responseColumns = {
  participationId: foalResponse.participationId,
  accountId: participation.accountId,
  status: foalResponse.status,
  message: foalResponse.message,
  createdAt: participation.joinedAt,
  updatedAt: foalResponse.updatedAt,
  proposedAt: foalResponse.proposedAt,
};

/** Réponse la plus récente du membre à cette annonce, ou null. */
export async function myFoalResponse(tx: Tx | Db, foalId: string, accountId: string): Promise<FoalResponseRow | null> {
  const [r] = await tx
    .select(responseColumns)
    .from(foalResponse)
    .innerJoin(participation, eq(participation.id, foalResponse.participationId))
    .where(and(eq(participation.interactionId, foalId), eq(participation.accountId, accountId)))
    .orderBy(desc(participation.joinedAt), desc(participation.id))
    .limit(1);
  return r ?? null;
}

export async function foalResponseById(tx: Tx | Db, foalId: string, participationId: string): Promise<FoalResponseRow | null> {
  const [r] = await tx
    .select(responseColumns)
    .from(foalResponse)
    .innerJoin(participation, eq(participation.id, foalResponse.participationId))
    .where(and(eq(participation.interactionId, foalId), eq(foalResponse.participationId, participationId)));
  return r ?? null;
}

export async function allFoalResponses(tx: Tx | Db, foalId: string): Promise<FoalResponseRow[]> {
  return tx
    .select(responseColumns)
    .from(foalResponse)
    .innerJoin(participation, eq(participation.id, foalResponse.participationId))
    .where(eq(participation.interactionId, foalId))
    .orderBy(asc(participation.joinedAt));
}

export async function activeFoalResponses(tx: Tx | Db, foalId: string): Promise<FoalResponseRow[]> {
  return (await allFoalResponses(tx, foalId)).filter((r) => FOAL_ACTIVE_RESPONSES.includes(r.status));
}

export interface FoalViewer {
  actor: Actor;
  isInitiator: boolean;
  my: FoalResponseRow | null;
  blocked: boolean;
}

export async function loadFoalViewer(tx: Tx | Db, foal: FoalRow, actor: Actor): Promise<FoalViewer> {
  return {
    actor,
    isInitiator: foal.initiatorId === actor.accountId,
    my: await myFoalResponse(tx, foal.interactionId, actor.accountId),
    blocked: await isBlockedBetween(tx as Tx, actor.accountId, foal.initiatorId),
  };
}

/** Dernier instant possible d'une annonce « Poulain orphelin » : le poulain a 30 jours. */
export const orphanLimitAt = (birth: string) => endOfParisDay(addDaysYmd(birth, FOAL_ORPHAN_MAX_AGE_DAYS));

/** Échéance à la publication : orphelin 72 h (sans dépasser ses 30 jours) ; poulinière 21 jours après la perte. */
export function initialDeadline(kind: FoalKind, eventDate: string, now: Date): Date {
  if (kind === "mare") return endOfParisDay(addDaysYmd(eventDate, FOAL_MARE_MAX_DAYS));
  const limit = orphanLimitAt(eventDate).getTime();
  return new Date(Math.min(now.getTime() + FOAL_ORPHAN_HOURS * 3_600_000, limit));
}

/** Prolongation d'un orphelin : 72 h de plus à partir de maintenant, jamais après ses 30 jours. */
export function extendedDeadline(foal: FoalRow, now: Date): Date | null {
  if (foal.kind !== "orphan") return null;
  const limit = orphanLimitAt(foal.eventDate).getTime();
  const next = Math.min(now.getTime() + FOAL_ORPHAN_HOURS * 3_600_000, limit);
  return next > foal.deadlineAt.getTime() ? new Date(next) : null;
}

export function foalContext(foal: FoalRow, v: FoalViewer, hasProposal: boolean, now: Date): FoalActionContext {
  return {
    status: foal.status,
    kind: foal.kind,
    isInitiator: v.isInitiator,
    myResponse: v.my?.status ?? null,
    hasProposal,
    canExtend: extendedDeadline(foal, now) !== null,
  };
}

const DENY_MESSAGES: Record<string, string> = {
  NOT_ALLOWED_FOR_ROLE: "Cette action n'est pas possible pour vous sur cette annonce.",
  INVALID_STATE: "Cette action n'est plus possible : l'annonce a changé.",
  RESPONSE_STATE: "Cette action n'est pas possible avec votre réponse actuelle.",
  PROPOSAL_PENDING: "Une mise en relation est déjà proposée : attendez la réponse ou annulez-la.",
  NO_PROPOSAL: "Aucune mise en relation n'est proposée.",
  CANNOT_EXTEND: "Cette annonce ne peut plus être prolongée.",
};

export function assertFoalCan(action: FoalAction, ctx: FoalActionContext) {
  const r = foalDenyReason(action, ctx);
  if (r) throw new AppError(409, r, DENY_MESSAGES[r] ?? "Action impossible.");
}

/** Sur la carte et dans la recherche : annonce publiée dont l'échéance n'est pas passée. */
export const isFoalOnMap = (foal: FoalRow, now: Date) => foal.status === "open" && foal.deadlineAt.getTime() >= now.getTime();

/** L'initiateur et les répondants voient toujours l'annonce ; les autres seulement tant qu'elle est sur la carte. */
export function canViewFoal(foal: FoalRow, v: FoalViewer, now: Date): boolean {
  if (v.isInitiator) return true;
  if (v.blocked) return false;
  if (v.my) return true;
  return isFoalOnMap(foal, now);
}

export interface Ctx {
  db: Db;
  actor: Actor;
  now?: Date;
  requestId?: string;
}

export const foalAudit = (tx: Tx, c: Ctx | null, foalId: string, action: string, before: unknown, after: unknown, reason?: string | null) =>
  audit(tx, {
    actorId: c ? c.actor.accountId : null,
    actorRole: c ? actorRole(c.actor) : "system",
    entityType: "foal_post",
    entityId: foalId,
    action,
    before,
    after,
    reason: reason ?? null,
    requestId: c?.requestId ?? null,
  });

/** Met fin à une réponse (et à la participation du socle). */
export async function endFoalResponse(tx: Tx, participationId: string, status: "not_retained" | "withdrawn" | "declined", reason: string, now: Date) {
  await tx.update(foalResponse).set({ status, endedAt: now, endReason: reason, updatedAt: now }).where(eq(foalResponse.participationId, participationId));
  await tx
    .update(participation)
    .set({ status: status === "not_retained" ? "cancelled" : "withdrawn", endedAt: now, endReason: reason })
    .where(eq(participation.id, participationId));
}

export const foalNotFound = () => new AppError(404, "NOT_FOUND", "Cette annonce n'existe pas ou n'est plus visible.");
