import { z } from "zod";

/**
 * Avis entre membres (validé par Mathieu le 18/12) : texte court sans note ni étoiles, seulement entre les deux
 * membres d'un échange abouti (relais réalisé, dépannage résolu, mise en relation Adopt my foal).
 * Chacun a 14 jours pour écrire ; les avis sont publiés quand les deux ont écrit, sinon au bout des 14 jours,
 * pour éviter les représailles. Affichés 36 mois sur le profil public. La personne visée peut répondre une fois
 * ou signaler l'avis au CRC, qui peut le masquer avec un motif.
 */
export const REVIEW_MIN_LENGTH = 10;
export const REVIEW_MAX_LENGTH = 300;
export const REVIEW_WINDOW_DAYS = 14;
export const REVIEW_DISPLAY_MONTHS = 36;

export const REVIEW_SERVICES = ["relay", "help", "adopt_my_foal"] as const;
export type ReviewService = (typeof REVIEW_SERVICES)[number];
export const REVIEW_SERVICE_LABELS: Record<ReviewService, string> = {
  relay: "Relais réalisé",
  help: "Dépannage résolu",
  adopt_my_foal: "Mise en relation Adopt my foal",
};

const reviewText = z
  .string()
  .trim()
  .min(REVIEW_MIN_LENGTH, `${REVIEW_MIN_LENGTH} caractères au moins`)
  .max(REVIEW_MAX_LENGTH, `${REVIEW_MAX_LENGTH} caractères au plus`);

export const reviewBody = z.object({ interactionId: z.uuid(), subjectId: z.uuid(), body: reviewText });
export type ReviewBody = z.infer<typeof reviewBody>;
export const reviewReplyBody = z.object({ body: reviewText });
export const reviewReportBody = z.object({ reason: z.string().trim().min(5, "Motif trop court").max(300) });
