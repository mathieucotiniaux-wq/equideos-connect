export const GROUP_ORDER_STATUSES = [
  "draft", // Brouillon
  "seeking", // Recherche de participants
  "franco_reached", // Franco atteint
  "ordering", // Commandes en cours
  "completed", // Complétée
  "delivered", // Livraison effectuée
  "terminated", // Terminée
  "expired", // Expirée
  "cancelled", // Annulée
] as const;
export type GroupOrderStatus = (typeof GROUP_ORDER_STATUSES)[number];

export const PARTICIPATION_STATUSES = [
  "interested", // Intéressé
  "placed", // Commande passée
  "paid", // Commande réglée
  "withdrawn", // Retiré
  "cancelled", // Annulé
  "undeclared", // Non déclaré
] as const;
export type ParticipationStatus = (typeof PARTICIPATION_STATUSES)[number];

/** Statuts qui comptent dans le cumul et font du membre un participant actif. */
export const ACTIVE_PARTICIPATION_STATUSES = ["interested", "placed", "paid"] as const satisfies readonly ParticipationStatus[];
export function isActiveParticipation(s: ParticipationStatus | null | undefined): boolean {
  return s === "interested" || s === "placed" || s === "paid";
}

export const ACCOUNT_STATUSES = ["pending", "validated", "refused", "suspended", "banned", "anonymized"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const ACCOUNT_ROLES = ["member", "crc", "admin"] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];

export const SERVICES = ["group_order", "relay", "help", "adopt_my_foal"] as const;
export type Service = (typeof SERVICES)[number];

export const PROPOSAL_ROLES = ["receiver", "initiator"] as const;
export type ProposalRole = (typeof PROPOSAL_ROLES)[number];

export const EXTENSION_STATUSES = ["pending", "accepted", "rejected"] as const;
export type ExtensionStatus = (typeof EXTENSION_STATUSES)[number];

/** Ma structure (profil) : sert aux alertes « Poulain orphelin », envoyées aux membres qui élèvent. */
export const PROFILE_ACTIVITIES = ["sport", "leisure", "breeding", "retirement"] as const;
export type ProfileActivity = (typeof PROFILE_ACTIVITIES)[number];
export const PROFILE_ACTIVITY_LABELS: Record<ProfileActivity, string> = { sport: "Sport", leisure: "Loisir", breeding: "Élevage", retirement: "Retraite" };
