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

/** Notifications réglables par le membre (Commander ensemble), dans l'ordre d'affichage. */
export const MEMBER_NOTIFICATION_EVENTS = [
  { event: "new_nearby", label: "Nouvelle commande groupée près de chez moi" },
  { event: "new_message", label: "Nouveau message dans une conversation" },
  { event: "member_joined", label: "Un membre rejoint ma commande (initiateur)" },
  { event: "franco_reached", label: "Franco atteint" },
  { event: "below_threshold", label: "Ma commande repasse sous le franco (initiateur)" },
  { event: "reminder_j15", label: "Rappel 15 jours avant la date limite" },
  { event: "reminder_eve", label: "Rappel la veille de la date limite" },
  { event: "deadline_reached", label: "Date limite atteinte" },
  { event: "reminder_declare", label: "Rappel pour déclarer ma commande passée ou réglée" },
  { event: "completed", label: "Tout le monde a réglé" },
  { event: "delivered", label: "Livraison effectuée" },
  { event: "expired", label: "Commande groupée expirée" },
  { event: "order_cancelled", label: "Commande groupée annulée" },
  { event: "participant_cancelled", label: "Un participant annule (initiateur)" },
  { event: "role_proposed", label: "On me propose un rôle" },
  { event: "role_answered", label: "Réponse à ma proposition de rôle" },
  { event: "receiver_left", label: "Le réceptionnaire se retire (initiateur)" },
  { event: "extension_requested", label: "Demande de report de la date limite" },
  { event: "extension_reminder", label: "Rappel de vote sur un report" },
  { event: "extension_accepted", label: "Report accepté" },
  { event: "extension_rejected", label: "Report refusé" },
  /** Toujours envoyées (elles concernent une commande déjà réglée ou une clôture) : affichées, non modifiables. */
  { event: "expired_paid", label: "Commande expirée alors que j'ai réglé", locked: true },
  { event: "forced_closed", label: "Clôture sans déclaration de ma part", locked: true },
] as const satisfies readonly { event: string; label: string; locked?: boolean }[];
export type MemberNotificationEvent = (typeof MEMBER_NOTIFICATION_EVENTS)[number]["event"];
