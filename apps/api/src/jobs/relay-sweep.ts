/**
 * Échéances de Trouver un relais, dans le même balayage que Commander ensemble (toutes les 5 minutes).
 * Chaque étape est idempotente ; les rappels ont une clé anti-doublon.
 */
import { sql } from "drizzle-orm";
import { RELAY_AUTO_CLOSE_DAYS } from "@equideos/shared";
import type { Db } from "../db/client";
import { notify } from "../services/notify";
import { closeRelay, reopenSelection } from "../services/relays/commands";
import { activeResponses, endResponse, loadRelayForUpdate, relayAudit } from "../services/relays/core";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface RelaySweepReport {
  confirmTimeouts: number;
  expired: number;
  closedUndeclared: number;
  reminders: number;
}

async function ids(db: Db, where: ReturnType<typeof sql>): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(sql`
    SELECT r.interaction_id AS id FROM relay_request r JOIN interaction i ON i.id = r.interaction_id WHERE ${where}`);
  return rows.map((r) => r.id);
}

const ts = (d: Date) => sql`${d.toISOString()}::timestamptz`;

export async function relaySweep(db: Db, now: Date = new Date()): Promise<RelaySweepReport> {
  const r: RelaySweepReport = { confirmTimeouts: 0, expired: 0, closedUndeclared: 0, reminders: 0 };

  // Le candidat retenu n'a pas confirmé à temps : Relais retenu → Réponses reçues.
  for (const id of await ids(db, sql`r.status = 'selected' AND r.confirm_deadline_at < ${ts(now)}`)) {
    await db.transaction(async (tx) => {
      const relay = await loadRelayForUpdate(tx, id);
      if (!relay || relay.status !== "selected" || !relay.confirmDeadlineAt || relay.confirmDeadlineAt > now) return;
      await reopenSelection(tx, relay, now, { timeout: true });
      await relayAudit(tx, null, id, "confirm_timeout", { status: "selected" }, { status: relay.status });
      r.confirmTimeouts++;
    });
  }

  // Fin du dernier créneau sans relais confirmé : Expirée.
  for (const id of await ids(db, sql`r.status IN ('published', 'responses_received', 'selected') AND i.deadline_at < ${ts(now)}`)) {
    await db.transaction(async (tx) => {
      const relay = await loadRelayForUpdate(tx, id);
      if (!relay || !["published", "responses_received", "selected"].includes(relay.status) || relay.deadlineAt >= now) return;
      const before = relay.status;
      const active = await activeResponses(tx, id);
      for (const a of active) await endResponse(tx, a.participationId, "not_retained", "expired", now);
      await closeRelay(tx, relay, "expired", now, { confirmDeadlineAt: null });
      await relayAudit(tx, null, id, "expire", { status: before }, { status: "expired" });
      await notify(tx, [relay.initiatorId, ...active.map((a) => a.accountId)], "relay_expired", {
        interactionId: id,
        payload: { firstSlotAt: relay.firstSlotAt.toISOString() },
      });
      r.expired++;
    });
  }

  // Relais confirmé jamais déclaré : clôture sans déclaration 7 jours après la fin du dernier créneau.
  const closeBefore = new Date(now.getTime() - RELAY_AUTO_CLOSE_DAYS * DAY);
  for (const id of await ids(db, sql`r.status = 'confirmed' AND i.deadline_at < ${ts(closeBefore)}`)) {
    await db.transaction(async (tx) => {
      const relay = await loadRelayForUpdate(tx, id);
      if (!relay || relay.status !== "confirmed" || relay.deadlineAt >= closeBefore) return;
      const relayPerson = (await activeResponses(tx, id)).find((x) => x.status === "confirmed");
      await closeRelay(tx, relay, "closed_undeclared", now);
      await relayAudit(tx, null, id, "close_undeclared", { status: "confirmed" }, { status: "closed_undeclared" });
      await notify(tx, [relay.initiatorId, ...(relayPerson ? [relayPerson.accountId] : [])], "relay_reminders", {
        interactionId: id,
        payload: { kind: "closed_undeclared" },
        dedupe: (a) => `relay:closed:${id}:${a}`,
      });
      r.closedUndeclared++;
    });
  }

  // Rappels (une seule fois chacun grâce à la clé anti-doublon).
  const remind = async (where: ReturnType<typeof sql>, kind: string, who: (row: Reminder) => string[], extra: (row: Reminder) => Record<string, unknown> = () => ({})) => {
    const rows = await db.execute<Reminder>(sql`
      SELECT r.interaction_id AS id, i.initiator_id, r.first_slot_at, r.confirm_deadline_at, r.selected_at,
             (SELECT pa.account_id FROM participation pa WHERE pa.id = r.selected_participation_id) AS selected_id,
             (SELECT pa.account_id FROM relay_response rr JOIN participation pa ON pa.id = rr.participation_id
                WHERE pa.interaction_id = r.interaction_id AND rr.status = 'confirmed' LIMIT 1) AS relay_id
      FROM relay_request r JOIN interaction i ON i.id = r.interaction_id WHERE ${where}`);
    for (const row of rows) {
      const recipients = who(row).filter(Boolean);
      if (!recipients.length) continue;
      r.reminders += await notify(db, recipients, "relay_reminders", {
        interactionId: row.id,
        payload: { kind, firstSlotAt: new Date(row.first_slot_at).toISOString(), ...extra(row) },
        dedupe: (a) => `relay:${kind}:${row.id}:${a}:${row.selected_at ? new Date(row.selected_at).getTime() : 0}`,
      });
    }
  };
  // 24 h après la publication sans réponse : à l'initiateur.
  await remind(
    sql`r.status = 'published' AND r.first_response_at IS NULL AND i.published_at < ${ts(new Date(now.getTime() - DAY))} AND i.deadline_at > ${ts(now)}`,
    "no_response",
    (x) => [x.initiator_id],
  );
  // 12 h après la sélection sans confirmation : au candidat retenu.
  await remind(sql`r.status = 'selected' AND r.selected_at < ${ts(new Date(now.getTime() - 12 * HOUR))}`, "confirm", (x) => [x.selected_id ?? ""], (x) => ({
    confirmBefore: x.confirm_deadline_at ? new Date(x.confirm_deadline_at).toISOString() : null,
  }));
  // Veille du premier créneau : à l'initiateur et au relais confirmé.
  await remind(
    sql`r.status = 'confirmed' AND r.first_slot_at > ${ts(now)} AND r.first_slot_at < ${ts(new Date(now.getTime() + DAY))}`,
    "eve",
    (x) => [x.initiator_id, x.relay_id ?? ""],
  );
  // Lendemain de la fin du dernier créneau : « Le relais s'est-il bien passé ? » à l'initiateur.
  await remind(sql`r.status = 'confirmed' AND i.deadline_at < ${ts(new Date(now.getTime() - 12 * HOUR))}`, "how_did_it_go", (x) => [x.initiator_id]);
  return r;
}

type Reminder = {
  id: string;
  initiator_id: string;
  first_slot_at: Date;
  confirm_deadline_at: Date | null;
  selected_at: Date | null;
  selected_id: string | null;
  relay_id: string | null;
};
