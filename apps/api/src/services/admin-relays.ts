/**
 * Back-office, Trouver un relais : contestations d'un relais déclaré « réalisé » et annulations de dernière minute.
 * Le CRC ne lit pas les conversations ; il voit la demande, les deux pseudos, les dates et les motifs.
 * Chaque décision a un motif, est gardée au journal et prévient les membres concernés.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { RELAY_COUNTERS_MONTHS } from "@equideos/shared";
import { interaction, lateCancellation, relayRequest } from "../db/schema";
import type { Db } from "../db/client";
import { AppError } from "../lib/errors";
import { assertCrc, type AdminCtx } from "./admin";
import { audit } from "./audit";
import { notify } from "./notify";
import { loadRelayForUpdate } from "./relays/core";

const since = (now: Date) => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - RELAY_COUNTERS_MONTHS);
  return d;
};

export interface ContestRow {
  relayId: string;
  commune: string;
  initiator: { id: string; pseudo: string };
  relay: { id: string; pseudo: string } | null;
  firstSlotAt: string;
  doneAt: string | null;
  contestedAt: string;
  reason: string | null;
  decision: "upheld" | "overturned" | null;
  resolvedAt: string | null;
}

export async function listContests(db: Db, opts: { open: boolean }): Promise<ContestRow[]> {
  const rows = await db.execute<{
    relay_id: string;
    commune: string;
    department: string;
    initiator_id: string;
    initiator: string;
    relay_account: string | null;
    relay_pseudo: string | null;
    first_slot_at: Date;
    done_at: Date | null;
    contested_at: Date;
    contest_reason: string | null;
    contest_decision: "upheld" | "overturned" | null;
    contest_resolved_at: Date | null;
  }>(sql`
    SELECT r.interaction_id AS relay_id, c.name AS commune, c.department, i.initiator_id, ip.pseudo AS initiator,
           rp.account_id AS relay_account, rpp.pseudo AS relay_pseudo,
           r.first_slot_at, r.done_at, r.contested_at, r.contest_reason, r.contest_decision, r.contest_resolved_at
    FROM relay_request r
    JOIN interaction i ON i.id = r.interaction_id
    JOIN commune c ON c.insee = i.commune_insee
    JOIN profile ip ON ip.account_id = i.initiator_id
    LEFT JOIN LATERAL (
      SELECT pa.account_id FROM relay_response rr JOIN participation pa ON pa.id = rr.participation_id
      WHERE pa.interaction_id = r.interaction_id AND rr.status = 'confirmed' LIMIT 1
    ) rp ON true
    LEFT JOIN profile rpp ON rpp.account_id = rp.account_id
    WHERE r.contested_at IS NOT NULL AND ${opts.open ? sql`r.contest_resolved_at IS NULL` : sql`r.contest_resolved_at IS NOT NULL`}
    ORDER BY r.contested_at ${opts.open ? sql`ASC` : sql`DESC`}
    LIMIT 200`);
  return rows.map((r) => ({
    relayId: r.relay_id,
    commune: `${r.commune} (${r.department})`,
    initiator: { id: r.initiator_id, pseudo: r.initiator },
    relay: r.relay_account ? { id: r.relay_account, pseudo: r.relay_pseudo ?? "Membre" } : null,
    firstSlotAt: new Date(r.first_slot_at).toISOString(),
    doneAt: r.done_at ? new Date(r.done_at).toISOString() : null,
    contestedAt: new Date(r.contested_at).toISOString(),
    reason: r.contest_reason,
    decision: r.contest_decision,
    resolvedAt: r.contest_resolved_at ? new Date(r.contest_resolved_at).toISOString() : null,
  }));
}

/**
 * Décision sur une contestation. « upheld » : le relais reste « réalisé » (et compte). « overturned » : la demande passe
 * en « clôturée sans déclaration » et ne compte plus dans les relais réalisés.
 */
export async function decideContest(c: AdminCtx, relayId: string, decision: "upheld" | "overturned", reason: string): Promise<void> {
  assertCrc(c.actor);
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const relay = await loadRelayForUpdate(tx, relayId);
    if (!relay || !relay.contestedAt) throw new AppError(404, "NOT_FOUND", "Contestation introuvable.");
    if (relay.contestResolvedAt) throw new AppError(409, "ALREADY_DECIDED", "Cette contestation a déjà été traitée.");
    await tx
      .update(relayRequest)
      .set({
        contestDecision: decision,
        contestResolvedAt: now,
        contestResolvedBy: c.actor.accountId,
        ...(decision === "overturned" ? { status: "closed_undeclared" as const } : {}),
      })
      .where(eq(relayRequest.interactionId, relayId));
    await audit(tx, {
      actorId: c.actor.accountId,
      actorRole: "crc",
      entityType: "relay_request",
      entityId: relayId,
      action: "contest_decision",
      before: { status: relay.status },
      after: { status: decision === "overturned" ? "closed_undeclared" : relay.status, decision },
      reason,
      requestId: c.requestId ?? null,
    });
    const [rp] = await tx.execute<{ account_id: string }>(sql`
      SELECT pa.account_id FROM relay_response rr JOIN participation pa ON pa.id = rr.participation_id
      WHERE pa.interaction_id = ${relayId} AND rr.status = 'confirmed' LIMIT 1`);
    await notify(tx, [relay.initiatorId, ...(rp ? [rp.account_id] : [])], "relay_contest_decided", {
      interactionId: relayId,
      payload: { decision, reason, firstSlotAt: relay.firstSlotAt.toISOString() },
    });
  });
}

export interface LateCancellationRow {
  id: string;
  account: { id: string; pseudo: string };
  kind: "initiator_cancel" | "relay_back_out";
  relayId: string;
  commune: string;
  createdAt: string;
  firstSlotAt: string;
  /** Motif donné par le membre au moment de l'annulation ou du désistement. */
  memberReason: string | null;
  voided: { at: string; reason: string | null } | null;
}

/** Annulations de dernière minute des 12 derniers mois (celles qui comptent, ou toutes). */
export async function listLateCancellations(db: Db, opts: { includeVoided: boolean; accountId?: string }, now: Date = new Date()): Promise<LateCancellationRow[]> {
  const rows = await db.execute<{
    id: string;
    account_id: string;
    pseudo: string;
    kind: "initiator_cancel" | "relay_back_out";
    relay_id: string;
    commune: string;
    department: string;
    created_at: Date;
    first_slot_at: Date;
    member_reason: string | null;
    voided_at: Date | null;
    void_reason: string | null;
  }>(sql`
    SELECT lc.id, lc.account_id, p.pseudo, lc.kind, lc.interaction_id AS relay_id, c.name AS commune, c.department,
           lc.created_at, r.first_slot_at, lc.voided_at, lc.void_reason,
           CASE WHEN lc.kind = 'initiator_cancel' THEN r.cancel_reason
                ELSE (SELECT rr.end_reason FROM relay_response rr JOIN participation pa ON pa.id = rr.participation_id
                      WHERE pa.interaction_id = lc.interaction_id AND pa.account_id = lc.account_id AND rr.status = 'backed_out'
                      ORDER BY rr.ended_at DESC LIMIT 1) END AS member_reason
    FROM late_cancellation lc
    JOIN profile p ON p.account_id = lc.account_id
    JOIN interaction i ON i.id = lc.interaction_id
    JOIN commune c ON c.insee = i.commune_insee
    JOIN relay_request r ON r.interaction_id = lc.interaction_id
    WHERE lc.created_at >= ${since(now).toISOString()}::timestamptz
      ${opts.includeVoided ? sql`` : sql`AND lc.voided_at IS NULL`}
      ${opts.accountId ? sql`AND lc.account_id = ${opts.accountId}` : sql``}
    ORDER BY lc.created_at DESC
    LIMIT 200`);
  return rows.map((r) => ({
    id: r.id,
    account: { id: r.account_id, pseudo: r.pseudo },
    kind: r.kind,
    relayId: r.relay_id,
    commune: `${r.commune} (${r.department})`,
    createdAt: new Date(r.created_at).toISOString(),
    firstSlotAt: new Date(r.first_slot_at).toISOString(),
    memberReason: r.member_reason,
    voided: r.voided_at ? { at: new Date(r.voided_at).toISOString(), reason: r.void_reason } : null,
  }));
}

/** Le membre conteste son annulation (urgence vétérinaire…) : le CRC la retire du compteur, avec un motif tracé. */
export async function voidLateCancellation(c: AdminCtx, id: string, reason: string): Promise<void> {
  assertCrc(c.actor);
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const [lc] = await tx.select().from(lateCancellation).where(eq(lateCancellation.id, id)).for("update");
    if (!lc) throw new AppError(404, "NOT_FOUND", "Annulation introuvable.");
    if (lc.voidedAt) throw new AppError(409, "ALREADY_DECIDED", "Cette annulation est déjà retirée du compteur.");
    await tx
      .update(lateCancellation)
      .set({ voidedAt: now, voidedBy: c.actor.accountId, voidReason: reason })
      .where(and(eq(lateCancellation.id, id), isNull(lateCancellation.voidedAt)));
    await audit(tx, {
      actorId: c.actor.accountId,
      actorRole: "crc",
      entityType: "account",
      entityId: lc.accountId,
      action: "late_cancellation_voided",
      before: { counted: true },
      after: { counted: false, relayId: lc.interactionId },
      reason,
      requestId: c.requestId ?? null,
    });
    const [i] = await tx.select({ id: interaction.id }).from(interaction).where(eq(interaction.id, lc.interactionId));
    await notify(tx, [lc.accountId], "relay_late_voided", { interactionId: i?.id, payload: { reason } });
  });
}
