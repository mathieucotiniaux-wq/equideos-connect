import { z } from "zod";

/**
 * Textes juridiques (rédigés et relus le 18/12, validés par Mathieu). La source fait foi dans les documents
 * partagés ; apps/api/src/legal/*.md en est la copie servie par l'API. Changer la version redemande l'accord.
 */
export const LEGAL_DOCUMENTS = ["cgu", "privacy"] as const;
export type LegalDocument = (typeof LEGAL_DOCUMENTS)[number];
export const LEGAL_VERSIONS: Record<LegalDocument, string> = { cgu: "1.0", privacy: "1.0" };
export const LEGAL_TITLES: Record<LegalDocument, string> = {
  cgu: "Conditions générales d'utilisation",
  privacy: "Politique de confidentialité",
};

/** Durées de conservation de la politique de confidentialité (validées le 18/12). */
export const RETENTION = {
  inactiveYears: 3,
  inactiveWarningDays: 30,
  identityYears: 5,
  contactYears: 1,
  connectionLogMonths: 12,
  refusedMonths: 6,
  messagesMonths: 12,
  postsMonths: 12,
  auditYears: 3,
} as const;

export const acceptDocumentsBody = z.object({ documents: z.array(z.enum(LEGAL_DOCUMENTS)).min(1).max(2) });
export const closeAccountBody = z.object({ password: z.string().min(1).max(200) });
