/**
 * Échéances de Se dépanner, dans le même balayage que les autres services (toutes les 5 minutes).
 * Chaque étape est idempotente ; les rappels ont une clé anti-doublon.
 */
import { sql } from "drizzle-orm";
import { HELP_RESOLVE_REMINDER_DAYS } from "@equideos/shared";
import type { Db } from "../db/client";
import { notify } from "../services/notify";
import { expireHelp } from "../services/help/commands";

const DAY = 86_400_000;
const ts = (d: Date) => sql`${d.toISOString()}::timestamptz`;

export interface HelpSweepReport {
  expired: number;
  reminders: number;
}

export async function helpSweep(db: Db, now: Date = new Date()): Promise<HelpSweepReport> {
  const r: HelpSweepReport = { expired: 0, reminders: 0 };

  // Échéance ou DLC atteinte : Fermée (expirée).
  const due = await db.execute<{ id: string }>(sql`
    SELECT h.interaction_id AS id FROM help_post h JOIN interaction i ON i.id = h.interaction_id
    WHERE h.status = 'open' AND i.deadline_at <= ${ts(now)}`);
  for (const { id } of due) if (await db.transaction((tx) => expireHelp(tx, id, now))) r.expired++;

  // Veille de l'échéance : prolonger, marquer résolue ou laisser expirer (une fois par échéance).
  const eve = await db.execute<{ id: string; initiator_id: string; kind: string; product: string; deadline_at: Date }>(sql`
    SELECT h.interaction_id AS id, i.initiator_id, h.kind, h.product, i.deadline_at FROM help_post h JOIN interaction i ON i.id = h.interaction_id
    WHERE h.status = 'open' AND i.deadline_at > ${ts(now)} AND i.deadline_at <= ${ts(new Date(now.getTime() + DAY))}`);
  for (const x of eve)
    r.reminders += await notify(db, [x.initiator_id], "help_reminders", {
      interactionId: x.id,
      payload: { kind: x.kind, product: x.product, reminder: "eve", canExtend: true },
      dedupe: (a) => `help:eve:${x.id}:${a}:${new Date(x.deadline_at).getTime()}`,
    });

  // 3 jours après avoir retenu une réponse : « C'est réglé ? » à l'initiateur (une fois par réponse retenue).
  const settled = await db.execute<{ id: string; initiator_id: string; kind: string; product: string; response_id: string; retained_at: Date }>(sql`
    SELECT h.interaction_id AS id, i.initiator_id, h.kind, h.product, hr.participation_id AS response_id, hr.retained_at
    FROM help_post h JOIN interaction i ON i.id = h.interaction_id
    JOIN participation pa ON pa.interaction_id = i.id JOIN help_response hr ON hr.participation_id = pa.id
    WHERE h.status = 'open' AND hr.status = 'retained' AND hr.retained_at <= ${ts(new Date(now.getTime() - HELP_RESOLVE_REMINDER_DAYS * DAY))}`);
  for (const x of settled)
    r.reminders += await notify(db, [x.initiator_id], "help_reminders", {
      interactionId: x.id,
      payload: { kind: x.kind, product: x.product, reminder: "settled" },
      dedupe: (a) => `help:settled:${x.id}:${a}:${x.response_id}:${new Date(x.retained_at).getTime()}`,
    });
  return r;
}
