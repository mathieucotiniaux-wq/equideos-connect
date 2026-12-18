/**
 * Conservation des données (politique de confidentialité, durées validées le 18/12) : lancé chaque nuit.
 * Les suppressions passent par `SET LOCAL equideos.purge = 'on'`, seul moyen de lever le verrou forbid_delete().
 */
import { sql } from "drizzle-orm";
import { RETENTION } from "@equideos/shared";
import type { Db } from "../db/client";
import { anonymizeAccount, closureBlockers } from "../services/account-closure";
import { notify } from "../services/notify";

const DAY = 86_400_000;
const PURGED_TEXT = "Texte effacé après 12 mois.";
const PURGED_MESSAGE = "Message effacé (conservation de 12 mois).";
const monthsAgo = (now: Date, n: number) => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d;
};
const yearsAgo = (now: Date, n: number) => monthsAgo(now, 12 * n);
const at = (d: Date) => sql`${d.toISOString()}::timestamptz`;

/** Dernière activité connue : connexion, usage d'une session, validation ou création. */
const lastActivitySql = sql`greatest(a.last_active_at, a.validated_at, a.created_at, (SELECT max(s.last_used_at) FROM session s WHERE s.account_id = a.id))`;

export interface RetentionReport {
  warned: number;
  closedInactive: number;
  closedRefused: number;
  archiveIdentity: number;
  archiveContact: number;
  connectionLogs: number;
  messages: number;
  posts: number;
  auditRows: number;
}

export async function retentionSweep(db: Db, now: Date = new Date()): Promise<RetentionReport> {
  const r: RetentionReport = { warned: 0, closedInactive: 0, closedRefused: 0, archiveIdentity: 0, archiveContact: 0, connectionLogs: 0, messages: 0, posts: 0, auditRows: 0 };
  const inactiveLimit = yearsAgo(now, RETENTION.inactiveYears);
  const warnLimit = new Date(inactiveLimit.getTime() + RETENTION.inactiveWarningDays * DAY);

  // 1. Comptes inactifs : avertissement 30 jours avant, puis fermeture (sauf engagement en cours).
  const inactive = await db.execute<{ id: string; last: Date }>(sql`
    SELECT a.id, ${lastActivitySql} AS last FROM account a
    WHERE a.status IN ('pending', 'validated', 'suspended') AND NOT ('crc' = ANY(a.roles)) AND ${lastActivitySql} < ${at(warnLimit)}`);
  for (const a of inactive) {
    const last = new Date(a.last);
    if (last >= inactiveLimit) {
      const closeOn = new Date(last.getTime() + (now.getTime() - inactiveLimit.getTime()));
      const n = await db.transaction((tx) =>
        notify(tx, [a.id], "account_inactive_warning", { payload: { closeOn: closeOn.toISOString() }, dedupe: () => `inactive-${last.toISOString()}` }),
      );
      r.warned += n > 0 ? 1 : 0;
    } else if ((await closureBlockers(db, a.id)).length === 0) {
      await db.transaction((tx) => anonymizeAccount(tx, a.id, "inactivity", now, null));
      r.closedInactive++;
    }
  }

  // 2. Inscriptions refusées depuis plus de 6 mois.
  const refused = await db.execute<{ id: string }>(sql`
    SELECT a.id FROM account a WHERE a.status = 'refused'
      AND coalesce((SELECT max(l.at) FROM audit_log l WHERE l.entity_type = 'account' AND l.entity_id = a.id), a.created_at) < ${at(monthsAgo(now, RETENTION.refusedMonths))}`);
  for (const a of refused) {
    await db.transaction((tx) => anonymizeAccount(tx, a.id, "refused", now, null));
    r.closedRefused++;
  }

  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL equideos.purge = 'on'`);
    // 3. Archive légale : identité 5 ans, coordonnées 1 an.
    r.archiveIdentity = (await tx.execute(sql`
      UPDATE legal_archive SET last_name = NULL, first_name = NULL
      WHERE identity_purge_at <= ${at(now)} AND (last_name IS NOT NULL OR first_name IS NOT NULL) RETURNING account_id`)).length;
    r.archiveContact = (await tx.execute(sql`
      UPDATE legal_archive SET email = NULL, phone = NULL, pseudo = NULL
      WHERE contact_purge_at <= ${at(now)} AND (email IS NOT NULL OR phone IS NOT NULL OR pseudo IS NOT NULL) RETURNING account_id`)).length;

    // 4. Messages : effacés 12 mois après la fin de l'échange.
    const msgLimit = monthsAgo(now, RETENTION.messagesMonths);
    r.messages = (await tx.execute(sql`
      UPDATE conversation_message m SET body = ${PURGED_MESSAGE}, purged_at = ${at(now)}
      FROM conversation cv JOIN interaction i ON i.id = cv.interaction_id
      WHERE m.conversation_id = cv.id AND m.purged_at IS NULL AND i.closed_at IS NOT NULL AND i.closed_at < ${at(msgLimit)}
      RETURNING m.id`)).length;

    // 5. Annonces et réponses : textes effacés 12 mois après la clôture (la trace sans texte reste pour les compteurs).
    const postLimit = monthsAgo(now, RETENTION.postsMonths);
    const posts = await tx.execute<{ id: string }>(sql`
      UPDATE interaction SET text_purged_at = ${at(now)}
      WHERE text_purged_at IS NULL AND closed_at IS NOT NULL AND closed_at < ${at(postLimit)} RETURNING id`);
    r.posts = posts.length;
    if (posts.length) {
      const ids = sql.join(posts.map((p) => sql`${p.id}::uuid`), sql`, `);
      await tx.execute(sql`UPDATE help_post SET description = NULL, close_note = NULL WHERE interaction_id IN (${ids})`);
      await tx.execute(sql`UPDATE relay_request SET description = ${PURGED_TEXT}, constraints = NULL WHERE interaction_id IN (${ids})`);
      await tx.execute(sql`UPDATE foal_post SET description = ${PURGED_TEXT}, close_note = NULL, feeding = NULL WHERE interaction_id IN (${ids})`);
      for (const t of ["help_response", "relay_response", "foal_response"])
        await tx.execute(sql`UPDATE ${sql.identifier(t)} x SET message = ${PURGED_TEXT}
          FROM participation pa WHERE pa.id = x.participation_id AND pa.interaction_id IN (${ids})`);
    }

    // 6. Suppressions : traces de connexion (1 an) et journal (3 ans).
    r.connectionLogs = (await tx.execute(sql`DELETE FROM connection_log WHERE at < ${at(monthsAgo(now, RETENTION.connectionLogMonths))} RETURNING id`)).length;
    r.auditRows = (await tx.execute(sql`DELETE FROM audit_log WHERE at < ${at(yearsAgo(now, RETENTION.auditYears))} RETURNING id`)).length;
  });
  return r;
}
