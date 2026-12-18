import { z } from "zod";
import { MAX_ESTIMATE_CENTS, MESSAGE_MAX_LENGTH } from "./constants";
import { PROPOSAL_ROLES } from "./enums";

export const ymdSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date attendue au format AAAA-MM-JJ");
export const postalCodeSchema = z.string().regex(/^\d{5}$/, "Code postal à 5 chiffres");
export const estimateCentsSchema = z
  .number()
  .int()
  .positive("Le montant doit être supérieur à 0")
  .max(MAX_ESTIMATE_CENTS, "Montant limité à 5 000 € HT par participant");
/** Code INSEE de la commune, quand plusieurs communes partagent un code postal. */
export const communeInseeSchema = z.string().regex(/^[0-9][0-9AB][0-9]{3}$/, "Code commune invalide");
export const reasonSchema = z.string().trim().min(5, "Motif trop court").max(500);

export const personNameSchema = z
  .string()
  .trim()
  .min(1, "Obligatoire")
  .max(60)
  .regex(/^[\p{L}][\p{L}' .-]*$/u, "Lettres, espace, apostrophe ou tiret");
/** Téléphone français, saisi librement (« 06 12 34 56 78 », « +33 6… ») et rangé en 0XXXXXXXXX. */
export const phoneSchema = z
  .string()
  .transform((s) => s.replace(/[\s.-]/g, "").replace(/^\+33/, "0").replace(/^0033/, "0"))
  .pipe(z.string().regex(/^0[1-9]\d{8}$/, "Numéro de téléphone français à 10 chiffres"));
export const customerNumberSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{3,20}$/, "Numéro client : lettres et chiffres, 3 à 20 caractères");

export const registerBody = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(10, "10 caractères minimum").max(200),
  pseudo: z
    .string()
    .trim()
    .min(3)
    .max(24)
    .regex(/^[A-Za-z0-9_.-]+$/, "Lettres, chiffres, point, tiret ou souligné"),
  postalCode: postalCodeSchema,
  communeInsee: communeInseeSchema.optional(),
  birthDate: ymdSchema,
  /** Identité privée : visible du service client seulement, jamais des autres membres. */
  firstName: personNameSchema,
  lastName: personNameSchema,
  phone: phoneSchema.optional(),
  customerNumber: customerNumberSchema.optional(),
  acceptTerms: z.literal(true),
  newsletter: z.boolean().optional(),
  /** Agit pour son activité professionnelle (éleveur, pension…) : mention « Professionnel » visible des membres. */
  professional: z.boolean().optional(),
});
export type RegisterBody = z.infer<typeof registerBody>;

export const loginBody = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
});
export type LoginBody = z.infer<typeof loginBody>;

export const createGroupOrderBody = z.object({
  postalCode: postalCodeSchema,
  communeInsee: communeInseeSchema.optional(),
  deadline: ymdSchema,
  estimateCents: estimateCentsSchema,
  description: z.string().trim().max(1000).optional(),
  receiverLater: z.boolean().optional(),
});
export type CreateGroupOrderBody = z.infer<typeof createGroupOrderBody>;

export const updateGroupOrderBody = createGroupOrderBody.partial();
export type UpdateGroupOrderBody = z.infer<typeof updateGroupOrderBody>;

export const joinBody = z.object({ estimateCents: estimateCentsSchema });
export const editEstimateBody = z.object({ estimateCents: estimateCentsSchema, confirmBelowThreshold: z.boolean().optional() });
export const withdrawBody = z.object({ confirmBelowThreshold: z.boolean().optional() });
export const placedBody = z.object({ actualCents: estimateCentsSchema.optional() });
export const reasonBody = z.object({ reason: reasonSchema });
export const deadlineBody = z.object({ deadline: ymdSchema });
export const extensionBody = z.object({ deadline: ymdSchema, message: z.string().trim().max(500).optional() });
export const voteBody = z.object({ accept: z.boolean() });
export const roleProposalBody = z.object({ role: z.enum(PROPOSAL_ROLES), candidatePseudo: z.string().trim().min(1) });

export const listScope = z.enum(["nearby", "mine"]);

/* Conversations */
/** Retire les caractères de contrôle (sauf retours à la ligne) et les lignes vides en trop. */
const cleanMessage = (s: string) =>
  s
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
export const messageBody = z.object({
  body: z
    .string()
    .transform(cleanMessage)
    .pipe(z.string().min(1, "Message vide").max(MESSAGE_MAX_LENGTH, `${MESSAGE_MAX_LENGTH} caractères au plus`)),
});
export const messagesQuery = z.object({
  /** Messages plus anciens que ce numéro (remonter l'historique). */
  before: z.coerce.number().int().positive().optional(),
  /** Messages plus récents que ce numéro (actualisation). */
  after: z.coerce.number().int().nonnegative().optional(),
});
export const markReadBody = z.object({ upToSeq: z.number().int().nonnegative() });
export const reportBody = z.object({ reason: reasonSchema });

/* Réglages des notifications */
export const notificationPreferencesBody = z.object({
  items: z
    .array(z.object({ event: z.string().min(1).max(40), push: z.boolean(), email: z.boolean(), radiusKm: z.number().int().min(20).max(200).optional() }))
    .min(1)
    .max(40),
});

/* Grille de franco (back-office) : nouvelle version, applicable aux commandes créées ensuite. */
export const FRANCO_MIN_CENTS = 5_000; // 50 € HT
export const FRANCO_MAX_CENTS = 500_000; // 5 000 € HT
export const francoGridBody = z.object({
  /** Premier jour d'application (heure de Paris) : aujourd'hui (tout de suite) ou plus tard. */
  effectiveFrom: ymdSchema,
  note: reasonSchema,
  thresholds: z
    .array(z.object({ zoneCode: z.string().min(1).max(10), thresholdCents: z.number().int().min(FRANCO_MIN_CENTS).max(FRANCO_MAX_CENTS).nullable() }))
    .min(1)
    .max(20),
  /** Département (« 22 », « 2A », « 971 ») ou code postal complet (« 22600 »), rattaché à une zone. */
  rules: z
    .array(z.object({ prefix: z.string().regex(/^(\d{2}|2A|2B|\d{3}|\d{5})$/, "Département ou code postal"), zoneCode: z.string().min(1).max(10) }))
    .min(1)
    .max(2000),
});
export type FrancoGridBody = z.infer<typeof francoGridBody>;

/* Signalement d'une annonce (relais, dépannage, Adopt my foal) au service client */
export const POST_REPORT_REASONS = ["sale", "forbidden_product", "off_topic", "inappropriate", "scam", "other"] as const;
export type PostReportReason = (typeof POST_REPORT_REASONS)[number];
export const POST_REPORT_REASON_LABELS: Record<PostReportReason, string> = {
  sale: "Vente d'un animal ou d'un produit",
  forbidden_product: "Produit interdit (médicament, vermifuge, soin)",
  off_topic: "Hors sujet pour ce service",
  inappropriate: "Propos déplacés ou insultants",
  scam: "Arnaque ou demande d'argent suspecte",
  other: "Autre",
};
export const postReportBody = z
  .object({ reason: z.enum(POST_REPORT_REASONS), note: z.string().trim().max(300).optional() })
  .refine((b) => b.reason !== "other" || (b.note?.length ?? 0) >= 5, { path: ["note"], message: "Précisez le motif" });
