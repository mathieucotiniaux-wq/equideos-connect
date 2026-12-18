/**
 * Trouver un relais : statuts, règles chiffrées, libellés, formulaires et machine à états.
 * Comme pour Commander ensemble, c'est la seule description des actions permises : le serveur s'en sert pour refuser,
 * l'application pour choisir les boutons. Les passages automatiques (expiration, délai de confirmation, clôture
 * sans déclaration) ne sont pas des actions : seul le serveur les déclenche.
 */
import { z } from "zod";
import { communeInseeSchema, postalCodeSchema, reasonSchema, ymdSchema } from "./schemas";

/* ───────────── Statuts ───────────── */

export const RELAY_STATUSES = [
  "published", // Publiée
  "responses_received", // Réponses reçues
  "selected", // Relais retenu (le candidat doit confirmer)
  "confirmed", // Confirmée
  "done", // Réalisée
  "closed_undeclared", // Clôturée sans déclaration
  "expired", // Expirée
  "cancelled", // Annulée
] as const;
export type RelayStatus = (typeof RELAY_STATUSES)[number];
export const RELAY_FINAL_STATUSES: readonly RelayStatus[] = ["done", "closed_undeclared", "expired", "cancelled"];
export const isRelayFinal = (s: RelayStatus) => RELAY_FINAL_STATUSES.includes(s);
/** États où la demande est sur la carte (tant que la fin du dernier créneau n'est pas passée). */
export const RELAY_OPEN_STATUSES: readonly RelayStatus[] = ["published", "responses_received", "selected"];

export const RELAY_RESPONSE_STATUSES = [
  "sent", // Envoyée
  "selected", // Retenue, à confirmer
  "confirmed", // Confirmée
  "not_retained", // Non retenue
  "withdrawn", // Retirée par le candidat (ou déclinée)
  "backed_out", // Désistée après confirmation
] as const;
export type RelayResponseStatus = (typeof RELAY_RESPONSE_STATUSES)[number];
export const RELAY_ACTIVE_RESPONSES: readonly RelayResponseStatus[] = ["sent", "selected", "confirmed"];

/** Types de relais (référentiel ; administrable plus tard depuis le back-office). */
export const RELAY_TASKS = ["feed_water", "health_check", "paddock", "rug", "clean_area", "absence_visit", "routine"] as const;
export type RelayTask = (typeof RELAY_TASKS)[number];
export const RELAY_TASK_LABELS: Record<RelayTask, string> = {
  feed_water: "Nourrir et abreuver",
  health_check: "Vérifier l'état général",
  paddock: "Sortir ou rentrer au paddock",
  rug: "Couverture ou masque",
  clean_area: "Nettoyer une zone de vie",
  absence_visit: "Visite pendant une absence",
  routine: "Consigne courante",
};

export const RELAY_EXPERIENCES = ["any", "comfortable", "experienced"] as const;
export type RelayExperience = (typeof RELAY_EXPERIENCES)[number];
export const RELAY_EXPERIENCE_LABELS: Record<RelayExperience, string> = {
  any: "Aucune expérience particulière",
  comfortable: "À l'aise avec les chevaux",
  experienced: "Expérimenté",
};

export const RELAY_STATUS_LABELS: Record<RelayStatus, string> = {
  published: "Publiée",
  responses_received: "Réponses reçues",
  selected: "Relais retenu",
  confirmed: "Confirmée",
  done: "Réalisée",
  closed_undeclared: "Clôturée sans déclaration",
  expired: "Expirée",
  cancelled: "Annulée",
};

export const RELAY_RESPONSE_STATUS_LABELS: Record<RelayResponseStatus, string> = {
  sent: "Envoyée",
  selected: "Retenue, à confirmer",
  confirmed: "Confirmée",
  not_retained: "Non retenue",
  withdrawn: "Retirée",
  backed_out: "Désistée",
};

/* ───────────── Règles chiffrées (décidées le 17/12/2026) ───────────── */

export const RELAY_MAX_SLOTS = 14;
export const RELAY_SPAN_DAYS = 30; // tous les créneaux dans les 30 jours qui suivent le début du premier
export const RELAY_FIRST_SLOT_MIN_HOURS = 2; // premier créneau au moins 2 h après la publication
export const RELAY_CONFIRM_HOURS = 24; // le candidat retenu confirme sous 24 h (ou avant le premier créneau)
export const RELAY_URGENT_HOURS = 48; // badge « urgent » si le premier créneau commence dans moins de 48 h
export const RELAY_AUTO_CLOSE_DAYS = 7; // clôture sans déclaration 7 jours après la fin du dernier créneau
export const RELAY_CONTEST_DAYS = 7; // le relais peut contester « Réalisée » pendant 7 jours
export const RELAY_LATE_CANCEL_HOURS = 24; // annulation ou désistement « de dernière minute »
export const RELAY_MAX_OPEN = 3; // demandes non closes par membre
export const RELAY_COUNTERS_MONTHS = 12; // compteurs publics sur 12 mois glissants
export const RELAY_PRIVATE_READONLY_DAYS = 30; // la conversation privée passe en lecture seule 30 jours après la clôture
export const RELAY_URGENT_ALERTS_PER_DAY = 3; // alertes de proximité au plus par membre et par jour
/** Version du texte d'avertissement accepté avant publication (exclusions, absence de garantie). */
export const RELAY_WARNING_VERSION = "2026-12-relais-v1";
/** Mots qui déclenchent un avertissement (pas un blocage) : actes exclus du service. */
export const RELAY_EXCLUDED_HINTS = ["injection", "piqûre", "vétérinaire", "soin", "transport", "van", "monte", "saillie"] as const;

/* ───────────── Formulaires ───────────── */

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure au format HH:MM");
export const relaySlotSchema = z
  .object({ date: ymdSchema, start: hhmm, end: hhmm })
  .refine((s) => s.end > s.start, { message: "L'heure de fin doit être après l'heure de début", path: ["end"] });
export type RelaySlotInput = z.infer<typeof relaySlotSchema>;

export const createRelayBody = z.object({
  postalCode: postalCodeSchema,
  communeInsee: communeInseeSchema.optional(),
  tasks: z.array(z.enum(RELAY_TASKS)).min(1, "Choisissez au moins un type de relais").max(RELAY_TASKS.length),
  description: z.string().trim().min(20, "20 caractères au moins").max(1000),
  horseCount: z.number().int().min(1).max(10),
  experience: z.enum(RELAY_EXPERIENCES),
  constraints: z.string().trim().max(500).optional(),
  slots: z.array(relaySlotSchema).min(1, "Ajoutez au moins un créneau").max(RELAY_MAX_SLOTS, `${RELAY_MAX_SLOTS} créneaux au plus`),
  acceptWarning: z.literal(true),
});
export type CreateRelayBody = z.infer<typeof createRelayBody>;

/** Description et contraintes se changent à tout moment ; le reste seulement tant que personne n'est retenu. */
export const updateRelayBody = createRelayBody.omit({ acceptWarning: true }).partial();
export type UpdateRelayBody = z.infer<typeof updateRelayBody>;

export const relayResponseBody = z.object({
  message: z.string().trim().min(10, "10 caractères au moins").max(500),
  /** Créneaux couverts ; absent = tous. */
  slotIds: z.array(z.uuid()).min(1).max(RELAY_MAX_SLOTS).optional(),
});
export type RelayResponseBody = z.infer<typeof relayResponseBody>;

export const relayCancelBody = z.object({ reason: reasonSchema });
export const relaySelectBody = z.object({ responseId: z.uuid() });

/* ───────────── Machine à états ───────────── */

export const RELAY_ACTIONS = [
  "edit_details", // description, contraintes
  "edit_key_fields", // créneaux, commune, chevaux, types
  "select_response",
  "unselect_response",
  "cancel",
  "declare_done",
  "report_absent",
  "respond",
  "edit_response",
  "withdraw_response",
  "confirm",
  "decline",
  "back_out",
  "contest",
] as const;
export type RelayAction = (typeof RELAY_ACTIONS)[number];

export interface RelayActionContext {
  status: RelayStatus;
  isInitiator: boolean;
  /** Statut de la réponse du demandeur, ou null s'il n'a jamais répondu. */
  myResponse: RelayResponseStatus | null;
  /** Le premier créneau a commencé. */
  started: boolean;
  /** La fin du dernier créneau est passée. */
  ended: boolean;
  /** Le délai de contestation après « Réalisée » court encore et personne n'a contesté. */
  contestOpen: boolean;
}

export type RelayDenyReason = "NOT_ALLOWED_FOR_ROLE" | "INVALID_STATE" | "NOT_STARTED" | "ENDED" | "RESPONSE_STATE";
type Check = (c: RelayActionContext) => RelayDenyReason | null;

const initiator: Check = (c) => (c.isInitiator ? null : "NOT_ALLOWED_FOR_ROLE");
const notInitiator: Check = (c) => (c.isInitiator ? "NOT_ALLOWED_FOR_ROLE" : null);
const states = (...allowed: RelayStatus[]): Check => (c) => (allowed.includes(c.status) ? null : "INVALID_STATE");
const mine = (...allowed: (RelayResponseStatus | null)[]): Check => (c) => (allowed.includes(c.myResponse) ? null : "RESPONSE_STATE");
const started: Check = (c) => (c.started ? null : "NOT_STARTED");
const notEnded: Check = (c) => (c.ended ? "ENDED" : null);

export const RELAY_ACTION_RULES: Record<RelayAction, Check[]> = {
  edit_details: [initiator, states("published", "responses_received", "selected", "confirmed")],
  edit_key_fields: [initiator, states("published", "responses_received")],
  select_response: [initiator, states("responses_received"), notEnded],
  unselect_response: [initiator, states("selected")],
  cancel: [initiator, states("published", "responses_received", "selected", "confirmed")],
  declare_done: [initiator, states("confirmed"), started],
  report_absent: [initiator, states("confirmed"), started],
  // Un candidat qui s'est retiré peut répondre de nouveau ; pas après un désistement.
  respond: [notInitiator, states("published", "responses_received", "selected"), notEnded, mine(null, "withdrawn", "not_retained")],
  edit_response: [notInitiator, states("published", "responses_received", "selected"), mine("sent", "selected")],
  withdraw_response: [notInitiator, states("published", "responses_received", "selected"), mine("sent", "selected")],
  confirm: [notInitiator, states("selected"), mine("selected")],
  decline: [notInitiator, states("selected"), mine("selected")],
  back_out: [notInitiator, states("confirmed"), notEnded, mine("confirmed")],
  contest: [notInitiator, states("done"), mine("confirmed"), (c) => (c.contestOpen ? null : "INVALID_STATE")],
};

export function relayDenyReason(action: RelayAction, ctx: RelayActionContext): RelayDenyReason | null {
  for (const check of RELAY_ACTION_RULES[action]) {
    const r = check(ctx);
    if (r) return r;
  }
  return null;
}

export const canDoRelay = (action: RelayAction, ctx: RelayActionContext) => relayDenyReason(action, ctx) === null;
export const allowedRelayActions = (ctx: RelayActionContext): RelayAction[] => RELAY_ACTIONS.filter((a) => canDoRelay(a, ctx));

/** Passages automatiques (serveur seulement). */
export const RELAY_AUTOMATIC_TRANSITIONS: ReadonlyArray<readonly [RelayStatus, RelayStatus]> = [
  ["published", "responses_received"], // première réponse
  ["responses_received", "published"], // toutes les réponses retirées
  ["selected", "responses_received"], // délai de confirmation dépassé
  ["selected", "published"], // idem, et plus aucune autre réponse
  ["published", "expired"],
  ["responses_received", "expired"],
  ["selected", "expired"],
  ["confirmed", "closed_undeclared"],
];

/** Tous les passages possibles hors correction du CRC. */
export const RELAY_ALLOWED_TRANSITIONS: ReadonlyArray<readonly [RelayStatus, RelayStatus]> = [
  ...RELAY_AUTOMATIC_TRANSITIONS,
  ["responses_received", "selected"], // sélection
  ["selected", "confirmed"], // confirmation du candidat
  ["confirmed", "responses_received"], // désistement, d'autres réponses restent
  ["confirmed", "published"], // désistement, plus aucune réponse
  ["confirmed", "done"],
  ["published", "cancelled"],
  ["responses_received", "cancelled"],
  ["selected", "cancelled"],
  ["confirmed", "cancelled"], // annulation ou « relais absent »
];

export const isAllowedRelayTransition = (from: RelayStatus, to: RelayStatus) =>
  RELAY_ALLOWED_TRANSITIONS.some(([a, b]) => a === from && b === to);

/** Notifications réglables de Trouver un relais, dans l'ordre d'affichage. */
export const RELAY_NOTIFICATION_EVENTS = [
  { event: "relay_urgent_nearby", label: "Demande de relais urgente près de chez moi" },
  { event: "relay_message", label: "Nouveau message d'une conversation de relais" },
  { event: "relay_response", label: "Nouvelle réponse à ma demande" },
  { event: "relay_selected", label: "On me retient comme relais" },
  { event: "relay_confirmed", label: "Mon relais confirme" },
  { event: "relay_declined", label: "Le candidat retenu décline ou ne confirme pas" },
  { event: "relay_not_retained", label: "Ma réponse n'est pas retenue" },
  { event: "relay_changed", label: "Une demande à laquelle j'ai répondu change" },
  { event: "relay_reopened", label: "Une demande est de nouveau ouverte" },
  { event: "relay_reminders", label: "Rappels (sans réponse, confirmation, veille, bilan)" },
  { event: "relay_done", label: "Relais déclaré réalisé" },
  { event: "relay_expired", label: "Demande expirée" },
  /** Toujours envoyées : elles changent un engagement déjà pris. */
  { event: "relay_cancelled", label: "Demande annulée", locked: true },
  { event: "relay_backed_out", label: "Mon relais se désiste", locked: true },
  { event: "relay_contest_decided", label: "Décision du service client sur une contestation", locked: true },
  { event: "relay_late_voided", label: "Annulation retirée de mon compteur", locked: true },
] as const satisfies readonly { event: string; label: string; locked?: boolean }[];
export type RelayNotificationEvent = (typeof RELAY_NOTIFICATION_EVENTS)[number]["event"];
