/**
 * Droit d'accès et de portabilité (RGPD, art. 15 et 20) : tout ce que l'app garde sur un membre, en JSON.
 * Les messages des autres membres et leurs données ne sont pas inclus.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { decrypt } from "../lib/crypto";

const rows = async (db: Db, q: ReturnType<typeof sql>) => (await db.execute<Record<string, unknown>>(q)).map((r) => ({ ...r }));

export async function exportAccount(db: Db, accountId: string) {
  const [acc] = await rows(db, sql`
    SELECT a.email, a.status, a.created_at, a.validated_at, a.last_active_at, p.pseudo, p.bio, p.postal_code, c.name AS commune,
           p.radius_km, p.activities, p.professional, pi.first_name, pi.last_name, pi.phone, pi.customer_number_enc, pi.customer_verified_at
    FROM account a JOIN profile p ON p.account_id = a.id JOIN commune c ON c.insee = p.commune_insee
    LEFT JOIN private_identity pi ON pi.account_id = a.id WHERE a.id = ${accountId}`);
  if (acc) {
    acc.customer_number = typeof acc.customer_number_enc === "string" ? decrypt(acc.customer_number_enc) : null;
    delete acc.customer_number_enc;
  }
  return {
    exportedAt: new Date().toISOString(),
    account: acc ?? null,
    consents: await rows(db, sql`SELECT document, version, accepted_at FROM consent WHERE account_id = ${accountId} ORDER BY accepted_at`),
    posts: await rows(db, sql`
      SELECT i.id, i.service, i.created_at, i.closed_at, coalesce(h.product, CASE WHEN f.kind IS NOT NULL THEN 'Adopt my foal' END, 'Demande de relais', go.ec_code) AS title,
             coalesce(h.description, f.description, r.description) AS text
      FROM interaction i LEFT JOIN help_post h ON h.interaction_id = i.id LEFT JOIN foal_post f ON f.interaction_id = i.id
      LEFT JOIN relay_request r ON r.interaction_id = i.id LEFT JOIN group_order go ON go.interaction_id = i.id
      WHERE i.initiator_id = ${accountId} ORDER BY i.created_at`),
    participations: await rows(db, sql`
      SELECT pa.interaction_id, i.service, pa.status, pa.joined_at, pa.ended_at,
             coalesce(rr.message, hr.message, fr.message) AS message
      FROM participation pa JOIN interaction i ON i.id = pa.interaction_id
      LEFT JOIN relay_response rr ON rr.participation_id = pa.id LEFT JOIN help_response hr ON hr.participation_id = pa.id
      LEFT JOIN foal_response fr ON fr.participation_id = pa.id
      WHERE pa.account_id = ${accountId} AND i.initiator_id <> ${accountId} ORDER BY pa.joined_at`),
    messages: await rows(db, sql`
      SELECT m.created_at, cv.interaction_id, m.body FROM conversation_message m JOIN conversation cv ON cv.id = m.conversation_id
      WHERE m.author_id = ${accountId} ORDER BY m.created_at`),
    moderationDecisions: await rows(db, sql`
      SELECT kind, reason, decided_at, contested_at, contest_text, resolved_at, outcome, outcome_reason
      FROM moderation_decision WHERE subject_id = ${accountId} ORDER BY decided_at`),
    reviewsWritten: await rows(db, sql`SELECT interaction_id, body, created_at, published_at FROM review WHERE author_id = ${accountId}`),
    reviewsReceived: await rows(db, sql`
      SELECT r.interaction_id, r.body, r.reply_body, coalesce(r.published_at, r.deadline_at) AS published_at FROM review r
      WHERE r.subject_id = ${accountId} AND r.hidden_at IS NULL AND coalesce(r.published_at, r.deadline_at) <= now()`),
    notificationPreferences: await rows(db, sql`SELECT service, event, push, email, radius_km FROM notification_preference WHERE account_id = ${accountId}`),
    connections: await rows(db, sql`SELECT at, ip, user_agent FROM connection_log WHERE account_id = ${accountId} ORDER BY at DESC`),
  };
}
