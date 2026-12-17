/**
 * Machine à états de Commander ensemble : la seule description des actions permises.
 * Le serveur s'en sert pour refuser une action, l'application pour choisir les boutons à afficher.
 * Les passages automatiques (franco, expiration, complétée…) ne sont PAS des actions : seul le serveur les déclenche.
 */
import type { GroupOrderStatus, ParticipationStatus } from "./enums";
import { isActiveParticipation } from "./enums";

export const GROUP_ORDER_ACTIONS = [
  "edit_draft",
  "publish",
  "edit_description",
  "cancel_order",
  "advance_deadline",
  "propose_extension",
  "vote_extension",
  "propose_role",
  "answer_role_proposal",
  "declare_delivered",
  "terminate",
  "join",
  "edit_estimate",
  "withdraw",
  "declare_placed",
  "declare_paid",
  "cancel_my_order",
] as const;
export type GroupOrderAction = (typeof GROUP_ORDER_ACTIONS)[number];

export interface ActionContext {
  orderStatus: GroupOrderStatus;
  /** La date limite est dépassée (heure de Paris). */
  deadlinePassed: boolean;
  isInitiator: boolean;
  isReceiver: boolean;
  /** Statut de la participation la plus récente du demandeur, ou null s'il n'a jamais participé. */
  myParticipation: ParticipationStatus | null;
  /** Nombre de participations actives (intéressé, passée, réglée), initiateur compris. */
  activeCount: number;
  hasPendingExtension: boolean;
  /** Le demandeur a déjà voté sur la demande de report en cours. */
  hasVotedExtension: boolean;
  /** Une proposition de rôle attend la réponse du demandeur. */
  hasPendingProposalForMe: boolean;
}

/** Raison d'un refus, stable et lisible par l'application. */
export type DenyReason = "NOT_ALLOWED_FOR_ROLE" | "INVALID_STATE" | "DEADLINE_PASSED" | "PARTICIPATION_STATE";

type Check = (c: ActionContext) => DenyReason | null;

const role = (ok: (c: ActionContext) => boolean): Check => (c) => (ok(c) ? null : "NOT_ALLOWED_FOR_ROLE");
const states = (...allowed: GroupOrderStatus[]): Check => (c) => (allowed.includes(c.orderStatus) ? null : "INVALID_STATE");
const beforeDeadline: Check = (c) => (c.deadlinePassed ? "DEADLINE_PASSED" : null);
const mine = (...allowed: (ParticipationStatus | null)[]): Check => (c) =>
  allowed.includes(c.myParticipation) ? null : "PARTICIPATION_STATE";
const when = (ok: (c: ActionContext) => boolean, reason: DenyReason): Check => (c) => (ok(c) ? null : reason);

const initiator = role((c) => c.isInitiator);
const OPEN: GroupOrderStatus[] = ["seeking", "franco_reached"];

/** Tableau des actions : chaque vérification doit passer, dans l'ordre. */
export const ACTION_RULES: Record<GroupOrderAction, Check[]> = {
  edit_draft: [initiator, states("draft")],
  publish: [initiator, states("draft")],
  edit_description: [initiator, states("draft", ...OPEN), (c) => (c.orderStatus === "draft" ? null : beforeDeadline(c))],
  cancel_order: [initiator, states("draft", ...OPEN, "ordering")],
  advance_deadline: [initiator, states(...OPEN), beforeDeadline, when((c) => c.activeCount === 1, "NOT_ALLOWED_FOR_ROLE")],
  propose_extension: [initiator, states(...OPEN), beforeDeadline, when((c) => !c.hasPendingExtension, "INVALID_STATE")],
  vote_extension: [
    role((c) => !c.isInitiator && isActiveParticipation(c.myParticipation)),
    states(...OPEN),
    beforeDeadline,
    when((c) => c.hasPendingExtension && !c.hasVotedExtension, "INVALID_STATE"),
  ],
  propose_role: [initiator, states(...OPEN), beforeDeadline, when((c) => c.activeCount > 1, "INVALID_STATE")],
  answer_role_proposal: [role((c) => c.hasPendingProposalForMe), states(...OPEN), beforeDeadline],
  declare_delivered: [role((c) => c.isReceiver || c.isInitiator), states("completed")],
  terminate: [initiator, states("delivered")],
  join: [role((c) => !c.isInitiator), states(...OPEN), beforeDeadline, mine(null, "withdrawn")],
  edit_estimate: [states(...OPEN), beforeDeadline, mine("interested")],
  withdraw: [role((c) => !c.isInitiator), states(...OPEN), beforeDeadline, mine("interested")],
  declare_placed: [states(...OPEN, "ordering"), mine("interested")],
  declare_paid: [states(...OPEN, "ordering"), mine("placed")],
  cancel_my_order: [states(...OPEN, "ordering"), mine("placed")],
};

/** null si l'action est permise, sinon la première raison de refus. */
export function denyReason(action: GroupOrderAction, ctx: ActionContext): DenyReason | null {
  for (const check of ACTION_RULES[action]) {
    const r = check(ctx);
    if (r) return r;
  }
  return null;
}

export function canDo(action: GroupOrderAction, ctx: ActionContext): boolean {
  return denyReason(action, ctx) === null;
}

export function allowedActions(ctx: ActionContext): GroupOrderAction[] {
  return GROUP_ORDER_ACTIONS.filter((a) => canDo(a, ctx));
}

/** Passages automatiques autorisés (utilisés par le serveur et vérifiés par les tests). */
export const AUTOMATIC_TRANSITIONS: ReadonlyArray<readonly [GroupOrderStatus, GroupOrderStatus]> = [
  ["seeking", "franco_reached"],
  ["franco_reached", "seeking"],
  ["seeking", "expired"],
  ["franco_reached", "ordering"],
  ["ordering", "completed"],
  ["delivered", "terminated"],
];

/** Tous les passages qu'une commande peut connaître hors correction du CRC. */
export const ALLOWED_TRANSITIONS: ReadonlyArray<readonly [GroupOrderStatus, GroupOrderStatus]> = [
  ...AUTOMATIC_TRANSITIONS,
  ["draft", "seeking"], // publication
  ["draft", "franco_reached"], // publication d'emblée au-dessus du seuil
  ["completed", "delivered"],
  ["draft", "cancelled"],
  ["seeking", "cancelled"],
  ["franco_reached", "cancelled"],
  ["ordering", "cancelled"],
];

export function isAllowedTransition(from: GroupOrderStatus, to: GroupOrderStatus): boolean {
  return ALLOWED_TRANSITIONS.some(([a, b]) => a === from && b === to);
}
