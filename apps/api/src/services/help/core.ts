/**
 * Cœur de Se dépanner : chargement verrouillé, réponse du demandeur, contexte pour la machine à états, visibilité
 * et échéance. Toute action passe par ici, dans une transaction.
 */
import { and, asc, desc, eq } from "drizzle-orm";
import {
  HELP_ACTIVE_RESPONSES,
  helpDenyReason,
  startOfParisDay,
  endOfParisDay,
  type HelpAction,
  type HelpActionContext,
  type HelpResponseStatus,
} from "@equideos/shared";
import { helpPost, helpResponse, interaction, participation } from "../../db/schema";
import type { Db, Tx } from "../../db/client";
import { AppError } from "../../lib/errors";
import { actorRole, type Actor } from "../actor";
import { audit } from "../audit";
import { isBlockedBetween } from "../group-orders/core";

export type HelpRow = typeof helpPost.$inferSelect & {
  initiatorId: string;
  deadlineAt: Date;
  publishedAt: Date | null;
  closedAt: Date | null;
  communeInsee: string;
  lat: number;
  lon: number;
  createdAt: Date;
};

async function selectHelp(tx: Tx, id: string, lock: boolean): Promise<HelpRow | null> {
  const q = tx
    .select({
      h: helpPost,
      initiatorId: interaction.initiatorId,
      deadlineAt: interaction.deadlineAt,
      publishedAt: interaction.publishedAt,
      closedAt: interaction.closedAt,
      communeInsee: interaction.communeInsee,
      lat: interaction.lat,
      lon: interaction.lon,
      createdAt: interaction.createdAt,
    })
    .from(helpPost)
    .innerJoin(interaction, eq(interaction.id, helpPost.interactionId))
    .where(eq(helpPost.interactionId, id));
  const rows = lock ? await q.for("update", { of: helpPost }) : await q;
  const row = rows[0];
  if (!row) return null;
  const { h, ...rest } = row;
  return { ...h, ...rest };
}

export const loadHelp = (tx: Tx, id: string) => selectHelp(tx, id, false);
export const loadHelpForUpdate = (tx: Tx, id: string) => selectHelp(tx, id, true);

export interface HelpResponseRow {
  participationId: string;
  accountId: string;
  status: HelpResponseStatus;
  message: string;
  quantity: number | null;
  createdAt: Date;
  updatedAt: Date;
  retainedAt: Date | null;
}

const responseColumns = {
  participationId: helpResponse.participationId,
  accountId: participation.accountId,
  status: helpResponse.status,
  message: helpResponse.message,
  quantity: helpResponse.quantity,
  createdAt: participation.joinedAt,
  updatedAt: helpResponse.updatedAt,
  retainedAt: helpResponse.retainedAt,
};

/** Réponse la plus récente du membre à cette annonce, ou null. */
export async function myHelpResponse(tx: Tx, helpId: string, accountId: string): Promise<HelpResponseRow | null> {
  const [r] = await tx
    .select(responseColumns)
    .from(helpResponse)
    .innerJoin(participation, eq(participation.id, helpResponse.participationId))
    .where(and(eq(participation.interactionId, helpId), eq(participation.accountId, accountId)))
    .orderBy(desc(participation.joinedAt), desc(participation.id))
    .limit(1);
  return r ?? null;
}

export async function helpResponseById(tx: Tx, helpId: string, participationId: string): Promise<HelpResponseRow | null> {
  const [r] = await tx
    .select(responseColumns)
    .from(helpResponse)
    .innerJoin(participation, eq(participation.id, helpResponse.participationId))
    .where(and(eq(participation.interactionId, helpId), eq(helpResponse.participationId, participationId)));
  return r ?? null;
}

export async function allHelpResponses(tx: Tx | Db, helpId: string): Promise<HelpResponseRow[]> {
  return tx
    .select(responseColumns)
    .from(helpResponse)
    .innerJoin(participation, eq(participation.id, helpResponse.participationId))
    .where(eq(participation.interactionId, helpId))
    .orderBy(asc(participation.joinedAt));
}

export async function activeHelpResponses(tx: Tx, helpId: string): Promise<HelpResponseRow[]> {
  return (await allHelpResponses(tx, helpId)).filter((r) => HELP_ACTIVE_RESPONSES.includes(r.status));
}

export interface HelpViewer {
  actor: Actor;
  isInitiator: boolean;
  my: HelpResponseRow | null;
  blocked: boolean;
}

export async function loadHelpViewer(tx: Tx, help: HelpRow, actor: Actor): Promise<HelpViewer> {
  return {
    actor,
    isInitiator: help.initiatorId === actor.accountId,
    my: await myHelpResponse(tx, help.interactionId, actor.accountId),
    blocked: await isBlockedBetween(tx, actor.accountId, help.initiatorId),
  };
}

export function helpContext(help: HelpRow, v: HelpViewer, retainedCount: number): HelpActionContext {
  return {
    status: help.status,
    kind: help.kind,
    isInitiator: v.isInitiator,
    myResponse: v.my?.status ?? null,
    retainedCount,
    extended: help.extendedAt !== null,
  };
}

const DENY_MESSAGES: Record<string, string> = {
  NOT_ALLOWED_FOR_ROLE: "Cette action n'est pas possible pour vous sur cette annonce.",
  INVALID_STATE: "Cette action n'est plus possible : l'annonce a changé.",
  RESPONSE_STATE: "Cette action n'est pas possible avec votre réponse actuelle.",
  ALREADY_EXTENDED: "L'annonce a déjà été prolongée une fois.",
  ONE_RETAINED: "Une demande retient une réponse à la fois : levez d'abord la sélection actuelle.",
};

export function assertHelpCan(action: HelpAction, ctx: HelpActionContext) {
  const r = helpDenyReason(action, ctx);
  if (r) throw new AppError(409, r, DENY_MESSAGES[r] ?? "Action impossible.");
}

/** Sur la carte et dans la recherche : annonce ouverte dont l'échéance n'est pas passée. */
export const isHelpOnMap = (help: HelpRow, now: Date) => help.status === "open" && help.deadlineAt.getTime() >= now.getTime();

/** L'initiateur et les répondants voient toujours l'annonce ; les autres seulement tant qu'elle est sur la carte. */
export function canViewHelp(help: HelpRow, v: HelpViewer, now: Date): boolean {
  if (v.isInitiator) return true;
  if (v.blocked) return false;
  if (v.my) return true;
  return isHelpOnMap(help, now);
}

/** Échéance réelle : fin du dernier jour choisi, jamais après le début du jour de la DLC. */
export function helpDeadlineAt(deadlineDay: string, dlc: string | null): Date {
  const end = endOfParisDay(deadlineDay);
  if (!dlc) return end;
  const dlcStart = startOfParisDay(dlc);
  return dlcStart.getTime() < end.getTime() ? dlcStart : end;
}

export interface Ctx {
  db: Db;
  actor: Actor;
  now?: Date;
  requestId?: string;
}

export const helpAudit = (tx: Tx, c: Ctx | null, helpId: string, action: string, before: unknown, after: unknown, reason?: string | null) =>
  audit(tx, {
    actorId: c ? c.actor.accountId : null,
    actorRole: c ? actorRole(c.actor) : "system",
    entityType: "help_post",
    entityId: helpId,
    action,
    before,
    after,
    reason: reason ?? null,
    requestId: c?.requestId ?? null,
  });

/** Met fin à une réponse (et à la participation du socle). */
export async function endHelpResponse(tx: Tx, participationId: string, status: "not_retained" | "withdrawn", reason: string, now: Date) {
  await tx.update(helpResponse).set({ status, endedAt: now, endReason: reason, updatedAt: now }).where(eq(helpResponse.participationId, participationId));
  await tx
    .update(participation)
    .set({ status: status === "withdrawn" ? "withdrawn" : "cancelled", endedAt: now, endReason: reason })
    .where(eq(participation.id, participationId));
}

export const helpNotFound = () => new AppError(404, "NOT_FOUND", "Cette annonce n'existe pas ou n'est plus visible.");
