import { GROUP_ORDER_STATUS_LABELS, PARTICIPATION_STATUS_LABELS, type AccountStatus } from "@equideos/shared";

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  pending: "En attente",
  validated: "Validé",
  refused: "Refusé",
  suspended: "Suspendu",
  banned: "Fermé",
  anonymized: "Anonymisé",
};

/** Verbe du bouton de décision vers ce statut. */
export const DECISION_LABELS: Partial<Record<AccountStatus, string>> = {
  validated: "Valider",
  refused: "Refuser",
  suspended: "Suspendre",
  banned: "Fermer le compte",
};

const dt = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const d = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric" });
export const dateTime = (iso: string | null) => (iso ? dt.format(new Date(iso)) : "—");
export const date = (iso: string | null) => (iso ? d.format(new Date(iso)) : "—");

export const ACTION_LABELS: Record<string, string> = {
  register: "Inscription",
  set_status: "Changement de statut",
  customer_verified: "N° client confirmé",
  customer_unverified: "Vérification du n° client retirée",
  crc_view_details: "Consultation des montants (CRC)",
  hide: "Message masqué",
  report: "Signalement",
  report_dismissed: "Signalement classé sans suite",
  publish: "Publication",
  join: "Inscription à la commande",
  withdraw: "Retrait",
  edit_estimate: "Montant modifié",
  declare_placed: "Commande passée",
  declare_paid: "Commande réglée",
  cancel: "Annulation",
  cancel_my_order: "Commande annulée par le participant",
  status_auto: "Changement automatique",
  expire: "Expiration",
  deadline_reached: "Date limite atteinte",
  forced_close: "Clôture forcée",
  delivered: "Livraison déclarée",
  terminate: "Terminée",
  terminate_auto: "Terminée (automatique)",
  create_draft: "Brouillon créé",
  update: "Brouillon modifié",
  advance_deadline: "Date limite avancée",
  propose_extension: "Report proposé",
  vote_extension: "Vote sur le report",
  extension_applied: "Report appliqué",
  propose_role: "Rôle proposé",
  revoke_role: "Proposition de rôle retirée",
  answer_role: "Réponse à une proposition de rôle",
  respond: "Réponse à une demande de relais",
  edit_response: "Réponse modifiée",
  withdraw_response: "Réponse retirée",
  decline: "Candidat retenu qui décline",
  select: "Candidat retenu",
  unselect: "Sélection annulée",
  confirm: "Relais confirmé",
  confirm_timeout: "Confirmation non reçue à temps",
  back_out: "Désistement du relais",
  declare_done: "Relais déclaré réalisé",
  report_absent: "Relais déclaré absent",
  contest: "Contestation du relais",
  close_undeclared: "Clôture sans déclaration",
  update_key_fields: "Créneaux ou lieu modifiés",
  late_cancellation_voided: "Annulation retirée du compteur",
  contest_decision: "Décision sur une contestation de relais",
  extend: "Annonce prolongée",
  retain: "Réponse retenue",
  unretain: "Sélection levée",
  propose: "Mise en relation proposée",
  franco_publish: "Nouvelle grille de franco",
  franco_cancel: "Grille à venir annulée",
  cancel_proposal: "Proposition annulée",
  accept_proposal: "Mise en relation acceptée",
  decline_proposal: "Proposition déclinée",
  proposal_timeout: "Proposition tombée (12 h)",
  resolve: "Annonce résolue",
  moderation_approve: "Validée par le service client",
  moderation_refuse: "Refusée par le service client",
  moderation_remove: "Retirée par le service client",
};

/** Libellé d'un statut quel que soit son type (compte, commande, participation). */
export function statusLabel(s: unknown): string {
  const k = String(s);
  return (
    (ACCOUNT_STATUS_LABELS as Record<string, string>)[k] ??
    (GROUP_ORDER_STATUS_LABELS as Record<string, string>)[k] ??
    (PARTICIPATION_STATUS_LABELS as Record<string, string>)[k] ??
    k
  );
}
