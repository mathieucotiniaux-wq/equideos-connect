import { and, eq, inArray, sql } from "drizzle-orm";
import { account, notification, notificationPreference } from "../db/schema";
import type { Tx } from "../db/client";
import { FOAL_ALERT_RADIUS_KM, FOAL_NOTIFICATION_EVENTS, HELP_NOTIFICATION_EVENTS, MEMBER_NOTIFICATION_EVENTS, RELAY_NOTIFICATION_EVENTS } from "@equideos/shared";

/** Événements de Commander ensemble et canal par défaut (voir la spécification). */
export const EVENTS = {
  new_nearby: { push: true, email: false },
  member_joined: { push: false, email: false },
  franco_reached: { push: true, email: false },
  below_threshold: { push: true, email: false },
  reminder_j15: { push: true, email: false },
  reminder_eve: { push: true, email: false },
  reminder_declare: { push: true, email: true },
  forced_closed: { push: true, email: true },
  deadline_reached: { push: true, email: false },
  completed: { push: true, email: false },
  delivered: { push: true, email: false },
  expired: { push: true, email: true },
  expired_paid: { push: true, email: true },
  order_cancelled: { push: true, email: true },
  role_proposed: { push: true, email: false },
  role_answered: { push: true, email: false },
  receiver_left: { push: true, email: false },
  extension_requested: { push: true, email: false },
  extension_reminder: { push: true, email: false },
  extension_accepted: { push: true, email: false },
  extension_rejected: { push: true, email: false },
  participant_cancelled: { push: true, email: false },
  crc_forced_close: { push: false, email: true },
  crc_late_cancellation: { push: false, email: true },
  crc_totals_mismatch: { push: false, email: true },
  new_message: { push: true, email: false },
  crc_message_reported: { push: false, email: true },
  account_validated: { push: false, email: true },
  account_refused: { push: false, email: true },
  account_suspended: { push: false, email: true },
  account_banned: { push: false, email: true },
  account_inactive_warning: { push: false, email: true },
  // Trouver un relais
  relay_urgent_nearby: { push: false, email: false }, // alerte de proximité : seulement si le membre l'active
  relay_message: { push: true, email: false },
  relay_response: { push: true, email: false },
  relay_selected: { push: true, email: true },
  relay_confirmed: { push: true, email: true },
  relay_declined: { push: true, email: false },
  relay_not_retained: { push: true, email: false },
  relay_changed: { push: true, email: false },
  relay_reopened: { push: true, email: false },
  relay_reminders: { push: true, email: false },
  relay_done: { push: true, email: false },
  relay_expired: { push: true, email: false },
  relay_cancelled: { push: true, email: true },
  relay_backed_out: { push: true, email: true },
  relay_contest_decided: { push: true, email: true },
  relay_late_voided: { push: false, email: true },
  crc_relay_contested: { push: false, email: true },
  // Se dépanner
  help_urgent_nearby: { push: false, email: false }, // alerte de proximité : seulement si le membre l'active
  help_message: { push: true, email: false },
  help_response: { push: true, email: false },
  help_retained: { push: true, email: false },
  help_reminders: { push: true, email: false },
  help_closed: { push: true, email: false },
  help_expired: { push: true, email: false },
  help_moderation: { push: true, email: true },
  crc_help_review: { push: false, email: true },
  crc_post_reported: { push: false, email: true },
  // Adopt my foal : l'alerte « Poulain orphelin » part même la nuit, hors du plafond des alertes urgentes
  foal_orphan_nearby: { push: true, email: true },
  foal_mare_nearby: { push: true, email: false },
  foal_response: { push: true, email: true },
  foal_proposal: { push: true, email: true },
  foal_proposal_answer: { push: true, email: true },
  foal_message: { push: true, email: false },
  foal_reminders: { push: true, email: false },
  foal_closed: { push: true, email: false },
  foal_expired: { push: true, email: true },
  foal_moderation: { push: true, email: true },
  // Avis entre membres
  review_received: { push: true, email: false },
  review_published: { push: true, email: false },
  review_replied: { push: true, email: false },
  review_hidden: { push: false, email: true },
  crc_review_reported: { push: false, email: true },
  // Décisions de modération : réponse à une contestation
  message_hidden: { push: false, email: true },
  moderation_contest_decided: { push: true, email: true },
  crc_moderation_contested: { push: false, email: true },
} as const;
export type NotificationEvent = keyof typeof EVENTS;

export type PreferenceService = "group_order" | "relay" | "help" | "adopt_my_foal";
export const PREFERENCE_SERVICES = ["group_order", "relay", "help", "adopt_my_foal"] as const;
const CATALOG = { group_order: MEMBER_NOTIFICATION_EVENTS, relay: RELAY_NOTIFICATION_EVENTS, help: HELP_NOTIFICATION_EVENTS, adopt_my_foal: FOAL_NOTIFICATION_EVENTS } as const;
const LOCKED = new Set<string>(
  [...MEMBER_NOTIFICATION_EVENTS, ...RELAY_NOTIFICATION_EVENTS, ...HELP_NOTIFICATION_EVENTS, ...FOAL_NOTIFICATION_EVENTS].filter((e) => "locked" in e && e.locked).map((e) => e.event),
);
/** Événements dont le réglage porte aussi un rayon (20 à 200 km). */
const WITH_RADIUS = new Set<string>(FOAL_NOTIFICATION_EVENTS.filter((e) => "radius" in e && e.radius).map((e) => e.event));
/** Service dont dépend le réglage d'un événement. */
const serviceOf = (event: string): PreferenceService =>
  event.startsWith("relay_") ? "relay" : event.startsWith("help_") ? "help" : event.startsWith("foal_") ? "adopt_my_foal" : "group_order";

/** Réglages effectifs d'un membre : son choix s'il en a fait un, sinon le réglage par défaut. */
export async function memberPreferences(tx: Tx, accountId: string, service: PreferenceService = "group_order") {
  const rows = await tx
    .select()
    .from(notificationPreference)
    .where(and(eq(notificationPreference.accountId, accountId), eq(notificationPreference.service, service)));
  const mine = new Map(rows.map((r) => [r.event, r]));
  return (CATALOG[service] as readonly { event: keyof typeof EVENTS; label: string; locked?: boolean }[]).map((e) => {
    const locked = "locked" in e && e.locked === true;
    const def = EVENTS[e.event];
    const p = locked ? undefined : mine.get(e.event);
    const radiusKm = WITH_RADIUS.has(e.event) ? (p?.radiusKm ?? FOAL_ALERT_RADIUS_KM) : undefined;
    return { event: e.event, label: e.label, locked, push: p?.push ?? def.push, email: p?.email ?? def.email, ...(radiusKm !== undefined ? { radiusKm } : {}) };
  });
}

export async function savePreferences(
  tx: Tx,
  accountId: string,
  items: { event: string; push: boolean; email: boolean; radiusKm?: number }[],
  service: PreferenceService = "group_order",
) {
  const allowed = new Set<string>(CATALOG[service].filter((e) => !LOCKED.has(e.event)).map((e) => e.event));
  for (const it of items) {
    if (!allowed.has(it.event)) continue;
    const radiusKm = WITH_RADIUS.has(it.event) ? (it.radiusKm ?? FOAL_ALERT_RADIUS_KM) : null;
    await tx
      .insert(notificationPreference)
      .values({ accountId, service, event: it.event, push: it.push, email: it.email, radiusKm })
      .onConflictDoUpdate({
        target: [notificationPreference.accountId, notificationPreference.service, notificationPreference.event],
        set: { push: it.push, email: it.email, radiusKm },
      });
  }
}

export interface NotifyOptions {
  interactionId?: string;
  payload?: Record<string, unknown>;
  /** Construit une clé anti-doublon par destinataire (rappels). */
  dedupe?: (accountId: string) => string;
}

/**
 * Boîte d'envoi : la notification est écrite dans la même transaction que l'action.
 * Le travailleur l'enverra ensuite (push, courriel) ; une action annulée n'envoie donc rien.
 */
export async function notify(tx: Tx, recipients: string[], event: NotificationEvent, opts: NotifyOptions = {}): Promise<number> {
  const unique = [...new Set(recipients)];
  if (unique.length === 0) return 0;
  const prefs = await tx
    .select()
    .from(notificationPreference)
    .where(and(inArray(notificationPreference.accountId, unique), eq(notificationPreference.service, serviceOf(event)), eq(notificationPreference.event, event)));
  const byAccount = new Map(prefs.map((p) => [p.accountId, p]));
  const rows = unique.map((accountId) => {
    // Une notification « verrouillée » part toujours selon le réglage par défaut.
    const pref = LOCKED.has(event) ? undefined : byAccount.get(accountId);
    const push = pref?.push ?? EVENTS[event].push;
    const email = pref?.email ?? EVENTS[event].email;
    return {
      accountId,
      event,
      interactionId: opts.interactionId ?? null,
      payload: opts.payload ?? {},
      pushStatus: push ? "pending" : "skipped",
      emailStatus: email ? "pending" : "none",
      dedupeKey: opts.dedupe ? opts.dedupe(accountId) : null,
    };
  });
  const inserted = await tx.insert(notification).values(rows).onConflictDoNothing({ target: notification.dedupeKey }).returning({ id: notification.id });
  return inserted.length;
}

/** Comptes du CRC (rôle crc ou admin) encore actifs. */
export async function crcAccounts(tx: Tx): Promise<string[]> {
  const rows = await tx
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.status, "validated"), sql`${account.roles} && ARRAY['crc','admin']::account_role[]`));
  return rows.map((r) => r.id);
}
