/**
 * Alertes de proximité des annonces urgentes (relais, dépannage) : aux membres qui les ont activées, dans leur rayon,
 * jamais entre membres qui se sont bloqués, et au plus 3 par jour et par membre, tous services confondus.
 */
import { sql } from "drizzle-orm";
import { RELAY_URGENT_ALERTS_PER_DAY, parisYmd, startOfParisDay } from "@equideos/shared";
import type { Tx } from "../db/client";

export const URGENT_EVENTS = ["relay_urgent_nearby", "help_urgent_nearby"] as const;
export type UrgentEvent = (typeof URGENT_EVENTS)[number];

export async function urgentRecipients(tx: Tx, interactionId: string, initiatorId: string, service: "relay" | "help", event: UrgentEvent, now: Date): Promise<string[]> {
  const dayStart = startOfParisDay(parisYmd(now));
  const events = sql.join(URGENT_EVENTS.map((e) => sql`${e}`), sql`, `);
  const rows = await tx.execute<{ id: string }>(sql`
    SELECT p.account_id AS id FROM profile p
    JOIN account a ON a.id = p.account_id AND a.status = 'validated'
    JOIN interaction i ON i.id = ${interactionId}
    JOIN notification_preference np ON np.account_id = p.account_id AND np.service = ${service}
      AND np.event = ${event} AND (np.push OR np.email)
    WHERE p.account_id <> ${initiatorId}
      AND ST_DWithin(p.approx_point, i.approx_point, p.radius_km * 1000)
      AND NOT EXISTS (SELECT 1 FROM block b WHERE (b.blocker_id = p.account_id AND b.blocked_id = ${initiatorId})
                                             OR (b.blocker_id = ${initiatorId} AND b.blocked_id = p.account_id))
      AND (SELECT count(*) FROM notification n WHERE n.account_id = p.account_id AND n.event IN (${events})
             AND n.created_at >= ${dayStart.toISOString()}::timestamptz) < ${RELAY_URGENT_ALERTS_PER_DAY}`);
  return rows.map((r) => r.id);
}
