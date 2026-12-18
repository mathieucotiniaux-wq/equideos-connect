/**
 * Échéances d'Adopt my foal, dans le même balayage que les autres services (toutes les 5 minutes).
 * Chaque étape est idempotente ; les rappels ont une clé anti-doublon.
 */
import { sql } from "drizzle-orm";
import { FOAL_PROPOSAL_HOURS, FOAL_PROPOSAL_REMINDER_HOURS, FOAL_KIND_LABELS, type FoalKind } from "@equideos/shared";
import type { Db } from "../db/client";
import { notify } from "../services/notify";
import { expireFoal, expireFoalProposal } from "../services/foal/commands";

const HOUR = 3_600_000;
const ts = (d: Date) => sql`${d.toISOString()}::timestamptz`;

export interface FoalSweepReport {
  expired: number;
  proposalsLapsed: number;
  reminders: number;
}

export async function foalSweep(db: Db, now: Date = new Date()): Promise<FoalSweepReport> {
  const r: FoalSweepReport = { expired: 0, proposalsLapsed: 0, reminders: 0 };

  // Proposition sans réponse depuis 12 h : la réponse redevient « envoyée ».
  const limit = new Date(now.getTime() - FOAL_PROPOSAL_HOURS * HOUR);
  const lapsed = await db.execute<{ id: string; response_id: string }>(sql`
    SELECT pa.interaction_id AS id, fr.participation_id AS response_id FROM foal_response fr
    JOIN participation pa ON pa.id = fr.participation_id JOIN foal_post f ON f.interaction_id = pa.interaction_id
    WHERE f.status = 'open' AND fr.status = 'proposed' AND fr.proposed_at <= ${ts(limit)}`);
  for (const x of lapsed) if (await db.transaction((tx) => expireFoalProposal(tx, x.id, x.response_id, limit, now))) r.proposalsLapsed++;

  // Échéance atteinte : Expirée.
  const due = await db.execute<{ id: string }>(sql`
    SELECT f.interaction_id AS id FROM foal_post f JOIN interaction i ON i.id = f.interaction_id
    WHERE f.status = 'open' AND i.deadline_at <= ${ts(now)}`);
  for (const { id } of due) if (await db.transaction((tx) => expireFoal(tx, id, now))) r.expired++;

  // 6 h après la proposition : relance au répondant (une fois par proposition).
  const pending = await db.execute<{ id: string; account_id: string; kind: FoalKind; proposed_at: Date }>(sql`
    SELECT pa.interaction_id AS id, pa.account_id, f.kind, fr.proposed_at FROM foal_response fr
    JOIN participation pa ON pa.id = fr.participation_id JOIN foal_post f ON f.interaction_id = pa.interaction_id
    WHERE f.status = 'open' AND fr.status = 'proposed' AND fr.proposed_at <= ${ts(new Date(now.getTime() - FOAL_PROPOSAL_REMINDER_HOURS * HOUR))}`);
  for (const x of pending)
    r.reminders += await notify(db, [x.account_id], "foal_reminders", {
      interactionId: x.id,
      payload: { kind: x.kind, label: FOAL_KIND_LABELS[x.kind], reminder: "proposal" },
      dedupe: (a) => `foal:proposal:${x.id}:${a}:${new Date(x.proposed_at).getTime()}`,
    });

  // Orphelin : 12 h avant la fin, proposer de prolonger (une fois par échéance).
  const ending = await db.execute<{ id: string; initiator_id: string; deadline_at: Date }>(sql`
    SELECT f.interaction_id AS id, i.initiator_id, i.deadline_at FROM foal_post f JOIN interaction i ON i.id = f.interaction_id
    WHERE f.status = 'open' AND f.kind = 'orphan' AND i.deadline_at > ${ts(now)} AND i.deadline_at <= ${ts(new Date(now.getTime() + 12 * HOUR))}`);
  for (const x of ending)
    r.reminders += await notify(db, [x.initiator_id], "foal_reminders", {
      interactionId: x.id,
      payload: { kind: "orphan", label: FOAL_KIND_LABELS.orphan, reminder: "ending" },
      dedupe: (a) => `foal:ending:${x.id}:${a}:${new Date(x.deadline_at).getTime()}`,
    });
  return r;
}
