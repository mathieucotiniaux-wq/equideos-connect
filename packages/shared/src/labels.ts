import type { GroupOrderStatus, ParticipationStatus } from "./enums";

export const GROUP_ORDER_STATUS_LABELS: Record<GroupOrderStatus, string> = {
  draft: "Brouillon",
  seeking: "Recherche de participants",
  franco_reached: "Franco atteint",
  ordering: "Commandes en cours",
  completed: "Complétée",
  delivered: "Livraison effectuée",
  terminated: "Terminée",
  expired: "Expirée",
  cancelled: "Annulée",
};

export const PARTICIPATION_STATUS_LABELS: Record<ParticipationStatus, string> = {
  interested: "Intéressé",
  placed: "Commande passée",
  paid: "Commande réglée",
  withdrawn: "Retiré",
  cancelled: "Annulé",
  undeclared: "Non déclaré",
};
