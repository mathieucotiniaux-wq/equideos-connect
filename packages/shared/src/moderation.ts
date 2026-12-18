import { z } from "zod";

/**
 * Décisions de modération et contestations (CGU « Contester une décision », DSA art. 17 et 20).
 * Chaque décision du service client qui touche un membre est enregistrée avec son motif ; le membre peut la contester
 * gratuitement pendant 6 mois, et la contestation est réexaminée par une autre personne que celle qui a décidé.
 */
export const MODERATION_KINDS = [
  "help_refused",
  "help_removed",
  "foal_removed",
  "message_hidden",
  "review_hidden",
  "account_suspended",
  "account_banned",
  "account_refused",
] as const;
export type ModerationKind = (typeof MODERATION_KINDS)[number];

export const MODERATION_KIND_LABELS: Record<ModerationKind, string> = {
  help_refused: "Annonce de dépannage non publiée",
  help_removed: "Annonce de dépannage retirée",
  foal_removed: "Annonce Adopt my foal retirée",
  message_hidden: "Message masqué",
  review_hidden: "Avis masqué",
  account_suspended: "Compte suspendu",
  account_banned: "Compte fermé",
  account_refused: "Inscription refusée",
};

/** Ce qu'une décision annulée change concrètement, montré au CRC avant de trancher. */
export const MODERATION_REVERSAL_EFFECTS: Record<ModerationKind, string> = {
  help_refused: "Le membre est prévenu qu'il peut republier son annonce.",
  help_removed: "Le membre est prévenu qu'il peut republier son annonce.",
  foal_removed: "Le membre est prévenu qu'il peut republier son annonce.",
  message_hidden: "Le message redevient visible dans la conversation.",
  review_hidden: "L'avis redevient visible sur le profil.",
  account_suspended: "Le compte est réactivé.",
  account_banned: "Le compte est réactivé.",
  account_refused: "Le compte est validé.",
};

export const CONTEST_WINDOW_MONTHS = 6;
export const CONTEST_CHANNELS = ["app", "email", "phone"] as const;
export type ContestChannel = (typeof CONTEST_CHANNELS)[number];
export const CONTEST_CHANNEL_LABELS: Record<ContestChannel, string> = { app: "dans l'app", email: "par e-mail", phone: "par téléphone" };
export const CONTEST_OUTCOMES = ["maintained", "reversed"] as const;
export type ContestOutcome = (typeof CONTEST_OUTCOMES)[number];

const contestText = z.string().trim().min(10, "Expliquez en 10 caractères au moins pourquoi vous contestez.").max(1000);
/** Contestation par le membre, dans l'app. */
export const contestBody = z.object({ text: contestText });
/** Contestation reçue par e-mail ou téléphone, saisie par le CRC. */
export const adminContestBody = z.object({ text: contestText, channel: z.enum(["email", "phone"]) });
export const contestDecisionBody = z.object({ outcome: z.enum(CONTEST_OUTCOMES), reason: z.string().trim().min(5).max(1000) });
