/**
 * Adopt my foal : prêt d'une poulinière qui a perdu son poulain pour élever un poulain orphelin sous la mère.
 * Deux sens d'annonce, statuts, règles chiffrées, formulaires et machine à états (décidés le 18/12/2026).
 *
 * L'application s'arrête à la mise en relation et à la conversation privée : ni suivi de l'adoption, ni compteur,
 * ni modèle de contrat. Contrat, transport, vétérinaire, documents SIRE et contrepartie se règlent hors de l'app.
 */
import { z } from "zod";
import { matchWords } from "./help";
import { communeInseeSchema, postalCodeSchema, reasonSchema, ymdSchema } from "./schemas";

/* ───────────── Sens et caractéristiques ───────────── */

export const FOAL_KINDS = ["orphan", "mare"] as const;
export type FoalKind = (typeof FOAL_KINDS)[number];
export const FOAL_KIND_LABELS: Record<FoalKind, string> = { orphan: "Poulain orphelin", mare: "Poulinière à prêter" };
/** Ce que cherche l'auteur de l'annonce. */
export const FOAL_KIND_HINTS: Record<FoalKind, string> = {
  orphan: "Je cherche une poulinière pour mon poulain",
  mare: "Ma jument a perdu son poulain et peut en élever un",
};

export const FOAL_SEXES = ["male", "female"] as const;
export type FoalSex = (typeof FOAL_SEXES)[number];
export const FOAL_SEX_LABELS: Record<FoalSex, string> = { male: "Mâle", female: "Femelle" };

export const FOAL_SIZES = ["small", "medium", "large"] as const;
export type FoalSize = (typeof FOAL_SIZES)[number];
export const FOAL_SIZE_LABELS: Record<FoalSize, string> = { small: "Petit gabarit (poney)", medium: "Gabarit moyen", large: "Grand gabarit" };

export const FOAL_TRISTATE = ["yes", "no", "unknown"] as const;
export type FoalTristate = (typeof FOAL_TRISTATE)[number];
export const FOAL_TRISTATE_LABELS: Record<FoalTristate, string> = { yes: "Oui", no: "Non", unknown: "Ne sait pas" };

/** Qui se déplace : du point de vue de l'auteur de l'annonce. */
export const FOAL_TRAVEL = ["i_move", "other_moves", "both"] as const;
export type FoalTravel = (typeof FOAL_TRAVEL)[number];
export const FOAL_TRAVEL_LABELS: Record<FoalKind, Record<FoalTravel, string>> = {
  orphan: { i_move: "Je peux amener le poulain", other_moves: "La jument doit venir", both: "L'un ou l'autre" },
  mare: { i_move: "La jument peut partir", other_moves: "Le poulain doit venir", both: "L'un ou l'autre" },
};

/* ───────────── Statuts ───────────── */

export const FOAL_STATUSES = [
  "open", // Publiée
  "matched", // En relation (état final : la suite se passe dans la conversation privée)
  "expired", // Expirée
  "cancelled", // Annulée par l'initiateur
  "removed", // Retirée par le service client
] as const;
export type FoalStatus = (typeof FOAL_STATUSES)[number];
export const FOAL_CLOSED_STATUSES: readonly FoalStatus[] = ["matched", "expired", "cancelled", "removed"];
export const FOAL_STATUS_LABELS: Record<FoalStatus, string> = {
  open: "Publiée",
  matched: "En relation",
  expired: "Expirée",
  cancelled: "Annulée",
  removed: "Retirée par le service client",
};

export const FOAL_CANCEL_REASONS = ["found_elsewhere", "foal_died", "mare_dry", "other"] as const;
export type FoalCancelReason = (typeof FOAL_CANCEL_REASONS)[number];
export const FOAL_CANCEL_REASON_LABELS: Record<FoalCancelReason, string> = {
  found_elsewhere: "Solution trouvée ailleurs",
  foal_died: "Poulain décédé",
  mare_dry: "Jument tarie",
  other: "Autre raison",
};

export const FOAL_RESPONSE_STATUSES = [
  "sent", // Envoyée
  "proposed", // Proposée par l'initiateur, en attente d'acceptation (12 h)
  "matched", // Mise en relation faite
  "declined", // Le répondant a décliné la proposition
  "not_retained", // Non retenue (à la fermeture)
  "withdrawn", // Retirée par le membre
] as const;
export type FoalResponseStatus = (typeof FOAL_RESPONSE_STATUSES)[number];
export const FOAL_ACTIVE_RESPONSES: readonly FoalResponseStatus[] = ["sent", "proposed"];
export const FOAL_RESPONSE_STATUS_LABELS: Record<FoalResponseStatus, string> = {
  sent: "Envoyée",
  proposed: "Mise en relation proposée",
  matched: "En relation",
  declined: "Déclinée",
  not_retained: "Non retenue",
  withdrawn: "Retirée",
};

/* ───────────── Règles chiffrées (décidées le 18/12/2026) ───────────── */

export const FOAL_ORPHAN_MAX_AGE_DAYS = 30; // poulain né il y a 30 jours au plus
export const FOAL_MARE_MAX_DAYS = 21; // perte du poulain il y a 21 jours au plus ; l'annonce expire 21 jours après
export const FOAL_ORPHAN_HOURS = 72; // un orphelin sans mise en relation expire après 72 h, prolongeable
export const FOAL_PROPOSAL_HOURS = 12; // le répondant accepte la proposition sous 12 h
export const FOAL_PROPOSAL_REMINDER_HOURS = 6; // relance au répondant 6 h après la proposition
export const FOAL_ALERT_RADIUS_KM = 200; // rayon par défaut des alertes, réglable de 20 à 200 km
export const FOAL_ALERT_RADIUS_MIN_KM = 20;
export const FOAL_MAX_OPEN_PER_KIND = 2; // annonces ouvertes par membre et par sens
export const FOAL_MAX_PHOTOS = 3; // les deux sens ; effacées à la fermeture
export const FOAL_WARNING_VERSION = "2026-12-adopt-my-foal-v1";

/** Vente interdite : ces mots empêchent la publication (le service n'est pas une bourse aux chevaux). « € » aussi. */
export const FOAL_BLOCKED_WORDS = ["a vendre", "vends", "vente", "prix", "euro", "achat", "acheter"] as const;
export function checkFoalText(text: string): string[] {
  const found = matchWords(text, FOAL_BLOCKED_WORDS);
  if (text.includes("€")) found.push("€");
  return found;
}

/* ───────────── Formulaires ───────────── */

const descriptionSchema = z.string().trim().min(20, "20 caractères au moins").max(500, "500 caractères au plus");
const breedSchema = z.string().trim().max(60).optional();

const common = {
  size: z.enum(FOAL_SIZES),
  breed: breedSchema,
  travel: z.enum(FOAL_TRAVEL),
  maxDistanceKm: z.number().int().min(0).max(500),
  description: descriptionSchema,
  postalCode: postalCodeSchema,
  communeInsee: communeInseeSchema.optional(),
  acceptWarning: z.literal(true),
};

export const createFoalBody = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("orphan"),
    /** Date de naissance du poulain. */
    eventDate: ymdSchema,
    sex: z.enum(FOAL_SEXES),
    colostrum: z.enum(FOAL_TRISTATE),
    feeding: z.string().trim().max(200).optional(),
    vetFollowed: z.boolean().default(false),
    ...common,
  }),
  z.object({
    kind: z.literal("mare"),
    /** Date de la mise bas ou de la perte du poulain. */
    eventDate: ymdSchema,
    lactating: z.literal(true, "La jument doit être en lactation"),
    mareAge: z.number().int().min(3).max(30),
    nursedBefore: z.enum(FOAL_TRISTATE),
    vaccinated: z.boolean().default(false),
    dewormed: z.boolean().default(false),
    ...common,
  }),
]);
export type CreateFoalBody = z.infer<typeof createFoalBody>;

/** Se corrigent tant que l'annonce est publiée ; le sens et les dates jamais (republier). */
export const updateFoalBody = z.object({
  description: descriptionSchema.optional(),
  breed: breedSchema,
  travel: z.enum(FOAL_TRAVEL).optional(),
  maxDistanceKm: z.number().int().min(0).max(500).optional(),
  feeding: z.string().trim().max(200).optional(),
});
export type UpdateFoalBody = z.infer<typeof updateFoalBody>;

export const foalResponseBody = z.object({ message: z.string().trim().min(10, "10 caractères au moins").max(500) });
export const foalCancelBody = z.object({ reason: z.enum(FOAL_CANCEL_REASONS), note: z.string().trim().max(300).optional() });
export const foalProposeBody = z.object({ responseId: z.uuid() });
export const foalRemoveBody = z.object({ reason: reasonSchema });

/* ───────────── Machine à états ───────────── */

export const FOAL_ACTIONS = [
  "edit",
  "extend",
  "propose",
  "cancel_proposal",
  "cancel",
  "republish",
  "respond",
  "edit_response",
  "withdraw_response",
  "accept_proposal",
  "decline_proposal",
] as const;
export type FoalAction = (typeof FOAL_ACTIONS)[number];

export interface FoalActionContext {
  status: FoalStatus;
  kind: FoalKind;
  isInitiator: boolean;
  myResponse: FoalResponseStatus | null;
  /** Une proposition de mise en relation attend une réponse. */
  hasProposal: boolean;
  /** Orphelin : le poulain a encore moins de 30 jours à la fin de la prolongation. */
  canExtend: boolean;
}

export type FoalDenyReason = "NOT_ALLOWED_FOR_ROLE" | "INVALID_STATE" | "RESPONSE_STATE" | "PROPOSAL_PENDING" | "NO_PROPOSAL" | "CANNOT_EXTEND";
type Check = (c: FoalActionContext) => FoalDenyReason | null;

const initiator: Check = (c) => (c.isInitiator ? null : "NOT_ALLOWED_FOR_ROLE");
const notInitiator: Check = (c) => (c.isInitiator ? "NOT_ALLOWED_FOR_ROLE" : null);
const open: Check = (c) => (c.status === "open" ? null : "INVALID_STATE");
const mine = (...allowed: (FoalResponseStatus | null)[]): Check => (c) => (allowed.includes(c.myResponse) ? null : "RESPONSE_STATE");

export const FOAL_ACTION_RULES: Record<FoalAction, Check[]> = {
  edit: [initiator, open],
  extend: [initiator, open, (c) => (c.kind === "orphan" && c.canExtend ? null : "CANNOT_EXTEND")],
  // Une seule proposition à la fois ; les autres réponses restent en secours.
  propose: [initiator, open, (c) => (c.hasProposal ? "PROPOSAL_PENDING" : null)],
  cancel_proposal: [initiator, open, (c) => (c.hasProposal ? null : "NO_PROPOSAL")],
  cancel: [initiator, open],
  republish: [initiator, (c) => (c.status === "expired" || c.status === "cancelled" ? null : "INVALID_STATE")],
  respond: [notInitiator, open, mine(null, "withdrawn")],
  edit_response: [notInitiator, open, mine("sent")],
  withdraw_response: [notInitiator, open, mine("sent", "proposed")],
  accept_proposal: [notInitiator, open, mine("proposed")],
  decline_proposal: [notInitiator, open, mine("proposed")],
};

export function foalDenyReason(action: FoalAction, ctx: FoalActionContext): FoalDenyReason | null {
  for (const check of FOAL_ACTION_RULES[action]) {
    const r = check(ctx);
    if (r) return r;
  }
  return null;
}
export const canDoFoal = (action: FoalAction, ctx: FoalActionContext) => foalDenyReason(action, ctx) === null;
export const allowedFoalActions = (ctx: FoalActionContext): FoalAction[] => FOAL_ACTIONS.filter((a) => canDoFoal(a, ctx));

/** Passages possibles. Une annonce close ne se rouvre jamais : « Republier » en crée une nouvelle, préremplie. */
export const FOAL_ALLOWED_TRANSITIONS: ReadonlyArray<readonly [FoalStatus, FoalStatus]> = [
  ["open", "matched"], // le répondant accepte la proposition
  ["open", "expired"],
  ["open", "cancelled"],
  ["open", "removed"],
];
export const isAllowedFoalTransition = (from: FoalStatus, to: FoalStatus) => FOAL_ALLOWED_TRANSITIONS.some(([a, b]) => a === from && b === to);

/** Notifications réglables d'Adopt my foal, dans l'ordre d'affichage. */
export const FOAL_NOTIFICATION_EVENTS = [
  { event: "foal_orphan_nearby", label: "Poulain orphelin près de chez moi (même la nuit)", radius: true },
  { event: "foal_mare_nearby", label: "Poulinière à prêter près de mon poulain orphelin" },
  { event: "foal_response", label: "Nouvelle réponse à mon annonce" },
  { event: "foal_proposal", label: "On me propose une mise en relation" },
  { event: "foal_proposal_answer", label: "Réponse à ma proposition de mise en relation" },
  { event: "foal_message", label: "Nouveau message d'une conversation Adopt my foal" },
  { event: "foal_reminders", label: "Rappels (proposition en attente, fin d'annonce)" },
  { event: "foal_closed", label: "Une annonce à laquelle j'ai répondu est close" },
  { event: "foal_expired", label: "Mon annonce a expiré" },
  /** Toujours envoyée : décision du service client sur mon annonce. */
  { event: "foal_moderation", label: "Décision du service client sur mon annonce", locked: true },
] as const satisfies readonly { event: string; label: string; locked?: boolean; radius?: boolean }[];
export type FoalNotificationEvent = (typeof FOAL_NOTIFICATION_EVENTS)[number]["event"];
