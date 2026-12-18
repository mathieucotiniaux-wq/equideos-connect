/**
 * Se dépanner : sens, catégories, statuts, règles chiffrées, contrôle des produits interdits, formulaires
 * et machine à états. Seule description des actions permises : le serveur s'en sert pour refuser, l'application
 * pour choisir les boutons. L'expiration et la modération ne sont pas des actions de membre.
 *
 * L'application ne gère ni prix, ni paiement, ni réservation : elle publie et met en relation. Toute contrepartie
 * se convient entre membres dans la conversation privée.
 */
import { z } from "zod";
import { communeInseeSchema, postalCodeSchema, reasonSchema, ymdSchema } from "./schemas";

/* ───────────── Sens, catégories, unités ───────────── */

export const HELP_KINDS = ["request", "offer"] as const;
export type HelpKind = (typeof HELP_KINDS)[number];
export const HELP_KIND_LABELS: Record<HelpKind, string> = { request: "Je cherche", offer: "Je propose" };
export const HELP_KIND_NOUNS: Record<HelpKind, string> = { request: "Demande", offer: "Offre" };

/** Catégories de la V1 (décidées le 17/12/2026). Aucune ne couvre médicaments, vermifuges ou animaux vivants. */
export const HELP_CATEGORIES = ["feed", "supplement", "forage", "bedding", "other"] as const;
export type HelpCategory = (typeof HELP_CATEGORIES)[number];
export const HELP_CATEGORY_RULES: Record<HelpCategory, { label: string; hint: string; dlc: boolean; sealed: boolean; review: boolean }> = {
  feed: { label: "Aliments", hint: "Granulés, floconnés, mash", dlc: true, sealed: true, review: false },
  supplement: { label: "Compléments", hint: "Compléments alimentaires sans visée de soin", dlc: true, sealed: true, review: false },
  forage: { label: "Fourrage", hint: "Foin, enrubanné", dlc: false, sealed: false, review: false },
  bedding: { label: "Litière", hint: "Paille, copeaux, granulés de litière", dlc: false, sealed: false, review: false },
  other: { label: "Autre", hint: "Vérifié par le service client avant publication", dlc: false, sealed: false, review: true },
};

export const HELP_UNITS = ["bag", "kg", "bale", "bundle", "litre", "bucket", "piece"] as const;
export type HelpUnit = (typeof HELP_UNITS)[number];
export const HELP_UNIT_LABELS: Record<HelpUnit, [singular: string, plural: string]> = {
  bag: ["sac", "sacs"],
  kg: ["kg", "kg"],
  bale: ["balle", "balles"],
  bundle: ["botte", "bottes"],
  litre: ["litre", "litres"],
  bucket: ["seau", "seaux"],
  piece: ["pièce", "pièces"],
};
export function formatQuantity(quantity: number, unit: HelpUnit): string {
  const [one, many] = HELP_UNIT_LABELS[unit];
  const n = Number.isInteger(quantity) ? String(quantity) : String(quantity).replace(".", ",");
  return `${n} ${quantity >= 2 ? many : one}`;
}

/* ───────────── Statuts ───────────── */

export const HELP_STATUSES = [
  "pending_review", // En attente de modération (catégorie « Autre »)
  "open", // Ouverte
  "closed", // Fermée (voir le motif)
] as const;
export type HelpStatus = (typeof HELP_STATUSES)[number];

export const HELP_CLOSE_REASONS = [
  "resolved", // Résolue avec au moins une réponse retenue
  "resolved_outside", // Résolue hors application
  "cancelled", // Annulée par l'initiateur
  "expired", // Échéance ou DLC atteinte
  "removed", // Retirée par la modération
] as const;
export type HelpCloseReason = (typeof HELP_CLOSE_REASONS)[number];

export const HELP_CANCEL_REASONS = ["no_longer_needed", "unavailable", "other"] as const;
export type HelpCancelReason = (typeof HELP_CANCEL_REASONS)[number];
export const HELP_CANCEL_REASON_LABELS: Record<HelpCancelReason, string> = {
  no_longer_needed: "Plus besoin",
  unavailable: "Article plus disponible",
  other: "Autre raison",
};

export const HELP_STATUS_LABELS: Record<HelpStatus, string> = {
  pending_review: "En attente de vérification",
  open: "Ouverte",
  closed: "Fermée",
};
export const HELP_CLOSE_REASON_LABELS: Record<HelpCloseReason, string> = {
  resolved: "Résolue",
  resolved_outside: "Résolue hors application",
  cancelled: "Annulée",
  expired: "Expirée",
  removed: "Retirée par la modération",
};

export const HELP_RESPONSE_STATUSES = [
  "sent", // Envoyée
  "retained", // Retenue
  "not_retained", // Non retenue (à la fermeture)
  "withdrawn", // Retirée par le membre
] as const;
export type HelpResponseStatus = (typeof HELP_RESPONSE_STATUSES)[number];
export const HELP_ACTIVE_RESPONSES: readonly HelpResponseStatus[] = ["sent", "retained"];
export const HELP_RESPONSE_STATUS_LABELS: Record<HelpResponseStatus, string> = {
  sent: "Envoyée",
  retained: "Retenue",
  not_retained: "Non retenue",
  withdrawn: "Retirée",
};

/* ───────────── Règles chiffrées (décidées le 17/12/2026) ───────────── */

export const HELP_DEFAULT_DAYS = 7; // échéance par défaut
export const HELP_MAX_DAYS = 30; // au plus 30 jours après la publication, prolongation comprise
export const HELP_MAX_OPEN = 5; // annonces ouvertes ou en attente par membre
export const HELP_URGENT_HOURS = 48; // « urgente » : besoin sous 48 h (demande seulement)
export const HELP_RESOLVE_REMINDER_DAYS = 3; // « C'est réglé ? » 3 jours après avoir retenu une réponse
export const HELP_REVIEW_BUSINESS_DAYS = 2; // le CRC répond sous 2 jours ouvrés
export const HELP_MAX_PHOTOS = 3; // offre seulement
export const HELP_PRIVATE_READONLY_DAYS = 30; // conversation d'une réponse retenue : écriture 30 jours après la fermeture
export const HELP_WARNING_VERSION = "2026-12-depannage-v1";

/* ───────────── Produits interdits ───────────── */

/**
 * Deux listes, en attendant leur gestion depuis le back-office (à valider par le juriste) :
 * les mots bloquants empêchent la publication, les mots à vérifier envoient l'annonce à la file du CRC.
 * Comparaison sans accents ni majuscules, sur des mots entiers (pluriel en « s » ou « x » compris).
 */
export const HELP_BLOCKED_WORDS = [
  "vermifuge",
  "ivermectine",
  "moxidectine",
  "praziquantel",
  "pyrantel",
  "fenbendazole",
  "antibiotique",
  "anti-inflammatoire",
  "phenylbutazone",
  "corticoide",
  "cortisone",
  "seringue",
  "aiguille",
  "medicament",
  "ordonnance",
  "vaccin",
  "poulain a vendre",
  "cheval a vendre",
  "jument a vendre",
  "poney a vendre",
] as const;
export const HELP_REVIEW_WORDS = [
  "pommade",
  "onguent",
  "traitement",
  "soin",
  "cicatrisant",
  "antiseptique",
  "desinfectant",
  "huile essentielle",
  "homeopathie",
  "plante medicinale",
  "vends",
  "a vendre",
  "prix",
  "euro",
] as const;

export const normalizeText = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/\s+/g, " ");

const wordRegex = (w: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[-\s]/g, "[-\\s]?")}[sx]?(?=$|[^\\p{L}\\p{N}])`, "u");
const BLOCKED = HELP_BLOCKED_WORDS.map((w) => [w, wordRegex(w)] as const);
const REVIEW = HELP_REVIEW_WORDS.map((w) => [w, wordRegex(w)] as const);

/** Mots d'une liste trouvés dans un texte (mots entiers, sans accents ni majuscules, pluriel en « s » ou « x » compris). */
export function matchWords(text: string, words: readonly string[]): string[] {
  const t = normalizeText(text);
  return words.filter((w) => wordRegex(w).test(t));
}

/** Mots bloquants et mots à vérifier trouvés dans un texte. « € » compte comme mot à vérifier. */
export function checkHelpText(text: string): { blocked: string[]; review: string[] } {
  const t = normalizeText(text);
  const blocked: string[] = BLOCKED.filter(([, r]) => r.test(t)).map(([w]) => w);
  const review: string[] = REVIEW.filter(([, r]) => r.test(t)).map(([w]) => w);
  if (text.includes("€")) review.push("€");
  // « a vendre » est bloquant pour un animal, à vérifier sinon : pas de doublon.
  return { blocked, review: blocked.some((b) => b.endsWith("a vendre")) ? review.filter((w) => w !== "a vendre") : review };
}

/* ───────────── Formulaires ───────────── */

const quantitySchema = z.number().positive("Quantité supérieure à 0").max(9999);

export const createHelpBody = z
  .object({
    kind: z.enum(HELP_KINDS),
    category: z.enum(HELP_CATEGORIES),
    product: z.string().trim().min(3, "3 caractères au moins").max(80, "80 caractères au plus"),
    quantity: quantitySchema,
    unit: z.enum(HELP_UNITS),
    description: z.string().trim().max(500).optional(),
    /** Date limite de consommation : obligatoire pour une offre dont la catégorie l'exige. */
    dlc: ymdSchema.optional(),
    /** Emballage d'origine fermé : obligatoire (coché) pour une offre dont la catégorie l'exige. */
    sealed: z.boolean().optional(),
    /** Demande seulement : besoin sous 48 h. */
    urgent: z.boolean().default(false),
    /** Dernier jour de l'annonce (heure de Paris) ; 7 jours par défaut. */
    deadline: ymdSchema.optional(),
    postalCode: postalCodeSchema,
    communeInsee: communeInseeSchema.optional(),
    acceptWarning: z.literal(true),
  })
  .superRefine((b, ctx) => {
    const rules = HELP_CATEGORY_RULES[b.category];
    if (b.kind === "offer" && rules.dlc && !b.dlc) ctx.addIssue({ code: "custom", path: ["dlc"], message: "Date limite de consommation obligatoire pour cette catégorie" });
    if (b.kind === "offer" && rules.sealed && b.sealed !== true)
      ctx.addIssue({ code: "custom", path: ["sealed"], message: "Seuls les produits dans leur emballage d'origine fermé peuvent être proposés" });
    if (b.kind === "offer" && b.urgent) ctx.addIssue({ code: "custom", path: ["urgent"], message: "L'urgence concerne seulement les demandes" });
  });
export type CreateHelpBody = z.infer<typeof createHelpBody>;

/** Texte et quantité se corrigent tant que l'annonce n'est pas fermée ; sens, catégorie et DLC jamais (republier). */
export const updateHelpBody = z.object({
  product: z.string().trim().min(3).max(80).optional(),
  quantity: quantitySchema.optional(),
  unit: z.enum(HELP_UNITS).optional(),
  description: z.string().trim().max(500).optional(),
});
export type UpdateHelpBody = z.infer<typeof updateHelpBody>;

export const helpExtendBody = z.object({ deadline: ymdSchema });
export const helpResponseBody = z.object({
  message: z.string().trim().min(10, "10 caractères au moins").max(500),
  /** Part souhaitée (demande) ou proposée (offre), dans l'unité de l'annonce. */
  quantity: quantitySchema.optional(),
});
export type HelpResponseBody = z.infer<typeof helpResponseBody>;
export const helpCancelBody = z.object({ reason: z.enum(HELP_CANCEL_REASONS), note: z.string().trim().max(300).optional() });
export const helpRetainBody = z.object({ responseId: z.uuid() });
export const helpModerationBody = z.object({ decision: z.enum(["approve", "refuse", "remove"]), reason: reasonSchema.optional() });

/* ───────────── Machine à états ───────────── */

export const HELP_ACTIONS = [
  "edit",
  "extend",
  "retain_response",
  "unretain_response",
  "resolve",
  "cancel",
  "republish",
  "respond",
  "edit_response",
  "withdraw_response",
] as const;
export type HelpAction = (typeof HELP_ACTIONS)[number];

export interface HelpActionContext {
  status: HelpStatus;
  kind: HelpKind;
  isInitiator: boolean;
  myResponse: HelpResponseStatus | null;
  /** Nombre de réponses retenues (pour l'initiateur). */
  retainedCount: number;
  /** La prolongation unique a déjà servi. */
  extended: boolean;
}

export type HelpDenyReason = "NOT_ALLOWED_FOR_ROLE" | "INVALID_STATE" | "RESPONSE_STATE" | "ALREADY_EXTENDED" | "ONE_RETAINED";
type Check = (c: HelpActionContext) => HelpDenyReason | null;

const initiator: Check = (c) => (c.isInitiator ? null : "NOT_ALLOWED_FOR_ROLE");
const notInitiator: Check = (c) => (c.isInitiator ? "NOT_ALLOWED_FOR_ROLE" : null);
const states = (...allowed: HelpStatus[]): Check => (c) => (allowed.includes(c.status) ? null : "INVALID_STATE");
const mine = (...allowed: (HelpResponseStatus | null)[]): Check => (c) => (allowed.includes(c.myResponse) ? null : "RESPONSE_STATE");

export const HELP_ACTION_RULES: Record<HelpAction, Check[]> = {
  edit: [initiator, states("pending_review", "open")],
  extend: [initiator, states("open"), (c) => (c.extended ? "ALREADY_EXTENDED" : null)],
  // Une offre se partage entre plusieurs membres ; une demande retient une réponse à la fois.
  retain_response: [initiator, states("open"), (c) => (c.kind === "request" && c.retainedCount > 0 ? "ONE_RETAINED" : null)],
  unretain_response: [initiator, states("open"), (c) => (c.retainedCount > 0 ? null : "INVALID_STATE")],
  resolve: [initiator, states("open")],
  cancel: [initiator, states("pending_review", "open")],
  republish: [initiator, states("closed")],
  respond: [notInitiator, states("open"), mine(null, "withdrawn")],
  edit_response: [notInitiator, states("open"), mine("sent")],
  withdraw_response: [notInitiator, states("open"), mine("sent", "retained")],
};

export function helpDenyReason(action: HelpAction, ctx: HelpActionContext): HelpDenyReason | null {
  for (const check of HELP_ACTION_RULES[action]) {
    const r = check(ctx);
    if (r) return r;
  }
  return null;
}
export const canDoHelp = (action: HelpAction, ctx: HelpActionContext) => helpDenyReason(action, ctx) === null;
export const allowedHelpActions = (ctx: HelpActionContext): HelpAction[] => HELP_ACTIONS.filter((a) => canDoHelp(a, ctx));

/** Passages possibles. Une annonce fermée ne se rouvre jamais : « Republier » en crée une nouvelle. */
export const HELP_ALLOWED_TRANSITIONS: ReadonlyArray<readonly [HelpStatus, HelpStatus]> = [
  ["pending_review", "open"], // le CRC accepte
  ["pending_review", "closed"], // le CRC refuse (retirée) ou l'initiateur annule
  ["open", "closed"], // résolue, annulée, expirée, retirée
];
export const isAllowedHelpTransition = (from: HelpStatus, to: HelpStatus) => HELP_ALLOWED_TRANSITIONS.some(([a, b]) => a === from && b === to);

/** Notifications réglables de Se dépanner, dans l'ordre d'affichage. */
export const HELP_NOTIFICATION_EVENTS = [
  { event: "help_urgent_nearby", label: "Demande de dépannage urgente près de chez moi" },
  { event: "help_message", label: "Nouveau message d'une conversation de dépannage" },
  { event: "help_response", label: "Nouvelle réponse à mon annonce" },
  { event: "help_retained", label: "Ma réponse est retenue, ou ne l'est plus" },
  { event: "help_reminders", label: "Rappels (veille de l'échéance, « C'est réglé ? »)" },
  { event: "help_closed", label: "Une annonce à laquelle j'ai répondu est close" },
  { event: "help_expired", label: "Mon annonce a expiré" },
  /** Toujours envoyée : décision du service client sur mon annonce. */
  { event: "help_moderation", label: "Décision du service client sur mon annonce", locked: true },
] as const satisfies readonly { event: string; label: string; locked?: boolean }[];
export type HelpNotificationEvent = (typeof HELP_NOTIFICATION_EVENTS)[number]["event"];
