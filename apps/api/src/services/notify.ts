import { and, eq, inArray, sql } from "drizzle-orm";
import { account, notification, notificationPreference } from "../db/schema";
import type { Tx } from "../db/client";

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
} as const;
export type NotificationEvent = keyof typeof EVENTS;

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
    .where(and(inArray(notificationPreference.accountId, unique), eq(notificationPreference.service, "group_order"), eq(notificationPreference.event, event)));
  const byAccount = new Map(prefs.map((p) => [p.accountId, p]));
  const rows = unique.map((accountId) => {
    const pref = byAccount.get(accountId);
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
