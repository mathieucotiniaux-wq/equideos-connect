/**
 * Envoi des notifications de la boîte d'envoi (table notification), appelé chaque minute par le travailleur.
 *
 * 1. Réservation d'un lot (prochaine tentative repoussée de 5 minutes) : deux travailleurs ne prennent jamais la même ligne.
 * 2. Envoi push (tous les appareils connectés du membre) et courriel (adresse du compte).
 * 3. Échec : nouvelle tentative après 2, 4, 8, 16 minutes ; abandon à la 5e. Une notification de plus de 48 h n'est plus envoyée.
 * Un compte qui n'est plus validé (suspendu, banni, anonymisé) ne reçoit rien, sauf les courriels sur son compte.
 */
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { account, notification, profile, session } from "../db/schema";
import type { Db } from "../db/client";
import type { NotificationEvent } from "../services/notify";
import { render, renderEmail } from "./templates";
import type { MailSender, PushMessage, PushSender } from "./senders";

export const MAX_ATTEMPTS = 5;
const BATCH = 100;
const LEASE_MINUTES = 5;
const MAX_AGE_HOURS = 48;

export interface Channels {
  push: PushSender | null;
  mail: MailSender | null;
  appUrl: string;
}

export interface DispatchReport {
  claimed: number;
  pushSent: number;
  pushFailed: number;
  noDevice: number;
  emailSent: number;
  emailFailed: number;
  skipped: number;
  expired: number;
}

type Row = {
  id: string;
  account_id: string;
  event: NotificationEvent;
  interaction_id: string | null;
  payload: Record<string, unknown>;
  push_status: string;
  email_status: string;
  attempts: number;
  created_at: Date;
};

export async function dispatchPending(db: Db, ch: Channels, now: Date = new Date()): Promise<DispatchReport> {
  const r: DispatchReport = { claimed: 0, pushSent: 0, pushFailed: 0, noDevice: 0, emailSent: 0, emailFailed: 0, skipped: 0, expired: 0 };
  const nowIso = now.toISOString();

  // Trop anciennes : un rappel de la veille n'a plus de sens.
  const stale = await db.execute(sql`
    UPDATE notification SET
      push_status = CASE WHEN push_status = 'pending' THEN 'expired' ELSE push_status END,
      email_status = CASE WHEN email_status = 'pending' THEN 'expired' ELSE email_status END
    WHERE (push_status = 'pending' OR email_status = 'pending')
      AND created_at < ${nowIso}::timestamptz - interval '${sql.raw(String(MAX_AGE_HOURS))} hours'
    RETURNING id`);
  r.expired = stale.length;

  const rows = await db.execute<Row>(sql`
    UPDATE notification SET attempts = attempts + 1,
      next_attempt_at = ${nowIso}::timestamptz + interval '${sql.raw(String(LEASE_MINUTES))} minutes'
    WHERE id IN (
      SELECT id FROM notification
      WHERE (push_status = 'pending' OR email_status = 'pending')
        AND (next_attempt_at IS NULL OR next_attempt_at <= ${nowIso}::timestamptz)
      ORDER BY created_at LIMIT ${BATCH}
      FOR UPDATE SKIP LOCKED)
    RETURNING id, account_id, event, interaction_id, payload, push_status, email_status, attempts, created_at`);
  r.claimed = rows.length;
  if (rows.length === 0) return r;

  const accountIds = [...new Set(rows.map((x) => x.account_id))];
  const people = await db
    .select({ id: account.id, email: account.email, status: account.status, pseudo: profile.pseudo })
    .from(account)
    .innerJoin(profile, eq(profile.accountId, account.id))
    .where(inArray(account.id, accountIds));
  const byId = new Map(people.map((p) => [p.id, p]));
  const devices = await db
    .select({ id: session.id, accountId: session.accountId, token: session.pushToken })
    .from(session)
    .where(and(inArray(session.accountId, accountIds), isNull(session.revokedAt), gt(session.expiresAt, now), sql`${session.pushToken} IS NOT NULL`));
  const orders = await orderContexts(db, [...new Set(rows.map((x) => x.interaction_id).filter((x): x is string => !!x))]);

  for (const n of rows) {
    const person = byId.get(n.account_id);
    // Les courriels sur le compte lui-même (refus, suspension…) partent quel que soit le statut, sauf compte anonymisé.
    const accountMail = n.event.startsWith("account_") && person?.status !== "anonymized";
    if (!person || (person.status !== "validated" && !accountMail)) {
      await finish(db, n.id, { push: n.push_status === "pending" ? "skipped" : undefined, email: n.email_status === "pending" ? "skipped" : undefined }, now);
      r.skipped++;
      continue;
    }
    const o = n.interaction_id ? orders.get(n.interaction_id) : undefined;
    const rendered = render(n.event, n.interaction_id, { commune: o?.commune ?? "", ecCode: String(n.payload.ecCode ?? o?.ecCode ?? ""), deadline: o?.deadline ?? null, payload: n.payload });
    const errors: string[] = [];
    let push: string | undefined;
    let email: string | undefined;

    if (n.push_status === "pending") {
      const mine = devices.filter((d) => d.accountId === n.account_id);
      if (!ch.push || mine.length === 0) {
        push = "no_device";
        r.noDevice++;
      } else {
        try {
          const msgs: PushMessage[] = mine.map((d) => ({ to: d.token!, title: rendered.title, body: rendered.body, data: { path: rendered.path } }));
          const tickets = await ch.push.send(msgs);
          for (const [k, t] of tickets.entries()) {
            if (!t.ok && t.deviceGone) await db.update(session).set({ pushToken: null }).where(eq(session.id, mine[k]!.id));
          }
          if (tickets.some((t) => t.ok)) {
            push = "sent";
            r.pushSent++;
          } else if (tickets.every((t) => !t.ok && t.deviceGone)) {
            push = "no_device";
            r.noDevice++;
          } else {
            errors.push(`push : ${tickets.map((t) => (t.ok ? "ok" : t.error)).join(", ")}`);
          }
        } catch (e) {
          errors.push(`push : ${(e as Error).message}`);
        }
      }
    }

    if (n.email_status === "pending") {
      if (!ch.mail) errors.push("courriel : aucun canal configuré");
      else
        try {
          await ch.mail.send({ to: person.email, ...renderEmail(rendered, { pseudo: person.pseudo, appUrl: ch.appUrl }) });
          email = "sent";
          r.emailSent++;
        } catch (e) {
          errors.push(`courriel : ${(e as Error).message}`);
        }
    }

    if (errors.length === 0) {
      await finish(db, n.id, { push, email }, now);
      continue;
    }
    const giveUp = n.attempts >= MAX_ATTEMPTS;
    if (n.push_status === "pending" && !push && giveUp) {
      push = "failed";
      r.pushFailed++;
    }
    if (n.email_status === "pending" && !email && giveUp) {
      email = "failed";
      r.emailFailed++;
    }
    await db
      .update(notification)
      .set({
        ...(push ? { pushStatus: push } : {}),
        ...(email ? { emailStatus: email } : {}),
        lastError: errors.join(" ; ").slice(0, 500),
        nextAttemptAt: giveUp ? null : new Date(now.getTime() + 2 ** n.attempts * 60_000),
        ...(push === "sent" || email === "sent" ? { sentAt: now } : {}),
      })
      .where(eq(notification.id, n.id));
  }
  return r;
}

async function finish(db: Db, id: string, s: { push?: string; email?: string }, now: Date) {
  await db
    .update(notification)
    .set({
      ...(s.push ? { pushStatus: s.push } : {}),
      ...(s.email ? { emailStatus: s.email } : {}),
      sentAt: s.push === "sent" || s.email === "sent" ? now : undefined,
      nextAttemptAt: null,
      lastError: null,
    })
    .where(eq(notification.id, id));
}

async function orderContexts(db: Db, ids: string[]) {
  const map = new Map<string, { commune: string; ecCode: string; deadline: string }>();
  if (ids.length === 0) return map;
  const rows = await db.execute<{ id: string; ec_code: string | null; name: string; department: string; deadline: string }>(sql`
    SELECT i.id, go.ec_code, c.name, c.department, to_char(i.deadline_at AT TIME ZONE 'Europe/Paris', 'YYYY-MM-DD') AS deadline
    FROM interaction i LEFT JOIN group_order go ON go.interaction_id = i.id JOIN commune c ON c.insee = i.commune_insee
    WHERE i.id IN ${sql`(${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})`}`);
  for (const o of rows) map.set(o.id, { commune: `${o.name} (${o.department})`, ecCode: o.ec_code ?? "", deadline: o.deadline });
  return map;
}
