/**
 * Back-office du CRC : comptes, signalements, commandes groupées, journal.
 * Règles : réservé aux rôles crc et admin ; chaque décision et chaque consultation des montants individuels
 * est tracée au journal avec son motif ; le CRC ne lit jamais les conversations, seulement les messages signalés.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { GROUP_ORDER_STATUSES, type AccountStatus, type GroupOrderStatus, type ParticipationStatus } from "@equideos/shared";
import { account, messageReport, privateIdentity, session } from "../db/schema";
import { decrypt } from "../lib/crypto";
import type { Db, Tx } from "../db/client";
import { AppError } from "../lib/errors";
import { isCrc, type Actor } from "./actor";
import { audit } from "./audit";
import { hideMessage } from "./conversations";
import { recordDecision } from "./moderation";
import { loadOrder } from "./group-orders/core";
import { notify } from "./notify";
import { trustCounters } from "./relays/core";

export function assertCrc(actor: Actor) {
  if (!isCrc(actor)) throw new AppError(403, "CRC_ONLY", "Réservé au service client Équidéos.");
}

export interface AdminCtx {
  db: Db;
  actor: Actor;
  requestId?: string;
  now?: Date;
}

const log = (c: AdminCtx, tx: Tx, entityType: string, entityId: string, action: string, before: unknown, after: unknown, reason: string | null) =>
  audit(tx, { actorId: c.actor.accountId, actorRole: "crc", entityType, entityId, action, before, after, reason, requestId: c.requestId ?? null });

/* ───────────── Tableau de bord ───────────── */

export async function dashboard(db: Db) {
  const [r] = await db.execute<Record<string, number>>(sql`
    SELECT
      (SELECT count(*)::int FROM account WHERE status = 'pending') AS pending_accounts,
      (SELECT count(*)::int FROM message_report WHERE handled_at IS NULL) AS open_reports,
      (SELECT count(*)::int FROM interaction_report WHERE handled_at IS NULL) AS open_post_reports,
      (SELECT count(*)::int FROM review WHERE reported_at IS NOT NULL AND report_handled_at IS NULL) AS open_review_reports,
      (SELECT count(*)::int FROM group_order WHERE status IN ('seeking','franco_reached')) AS open_orders,
      (SELECT count(*)::int FROM group_order WHERE status = 'ordering') AS ordering_orders,
      (SELECT count(*)::int FROM group_order WHERE status = 'completed' AND forced_closed_at IS NOT NULL) AS forced_closed,
      (SELECT count(*)::int FROM account WHERE status = 'validated') AS members,
      (SELECT count(*)::int FROM relay_request WHERE contested_at IS NOT NULL AND contest_resolved_at IS NULL) AS open_contests,
      (SELECT count(*)::int FROM relay_request WHERE status IN ('published','responses_received','selected','confirmed')) AS open_relays,
      (SELECT count(*)::int FROM late_cancellation WHERE voided_at IS NULL AND created_at >= now() - interval '12 months') AS late_cancellations,
      (SELECT count(*)::int FROM help_post WHERE status = 'pending_review' OR (status = 'open' AND review_words IS NOT NULL AND reviewed_at IS NULL)) AS help_queue,
      (SELECT count(*)::int FROM help_post WHERE status = 'open') AS open_helps,
      (SELECT count(*)::int FROM foal_post WHERE status = 'open') AS open_foals,
      (SELECT count(*)::int FROM moderation_decision WHERE contested_at IS NOT NULL AND resolved_at IS NULL) AS open_moderation_contests`);
  return {
    pendingAccounts: r!.pending_accounts!,
    openReports: r!.open_reports!,
    openPostReports: r!.open_post_reports!,
    openReviewReports: r!.open_review_reports!,
    openModerationContests: r!.open_moderation_contests!,
    openOrders: r!.open_orders!,
    orderingOrders: r!.ordering_orders!,
    forcedClosed: r!.forced_closed!,
    members: r!.members!,
    openContests: r!.open_contests!,
    openRelays: r!.open_relays!,
    lateCancellations: r!.late_cancellations!,
    helpQueue: r!.help_queue!,
    openHelps: r!.open_helps!,
    openFoals: r!.open_foals!,
  };
}

/* ───────────── Comptes ───────────── */

export interface AccountRow {
  id: string;
  email: string;
  pseudo: string;
  status: AccountStatus;
  roles: string[];
  commune: string;
  postalCode: string;
  createdAt: string;
  validatedAt: string | null;
  lastActiveAt: string | null;
}

export async function listAccounts(db: Db, opts: { status?: AccountStatus; q?: string; id?: string }): Promise<AccountRow[]> {
  const q = opts.q?.trim();
  const rows = await db.execute<{
    id: string;
    email: string;
    pseudo: string;
    status: AccountStatus;
    roles: string[];
    name: string;
    department: string;
    postal_code: string;
    created_at: Date;
    validated_at: Date | null;
    last_active_at: Date | null;
    professional: boolean;
  }>(sql`
    SELECT a.id, a.email, p.pseudo, a.status, a.roles, c.name, c.department, p.postal_code, a.created_at, a.validated_at, a.last_active_at, p.professional
    FROM account a JOIN profile p ON p.account_id = a.id JOIN commune c ON c.insee = p.commune_insee
    WHERE ${opts.status ? sql`a.status = ${opts.status}` : sql`true`}
      ${opts.id ? sql`AND a.id = ${opts.id}` : sql``}
      ${q ? sql`AND (a.email ILIKE ${"%" + q + "%"} OR p.pseudo ILIKE ${"%" + q + "%"} OR p.postal_code = ${q})` : sql``}
    ORDER BY ${opts.status === "pending" ? sql`a.created_at ASC` : sql`a.created_at DESC`}
    LIMIT 200`);
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    pseudo: r.pseudo,
    status: r.status,
    roles: parseArray(r.roles),
    commune: `${r.name} (${r.department})`,
    postalCode: r.postal_code,
    createdAt: new Date(r.created_at).toISOString(),
    validatedAt: r.validated_at ? new Date(r.validated_at).toISOString() : null,
    lastActiveAt: r.last_active_at ? new Date(r.last_active_at).toISOString() : null,
    professional: r.professional,
  }));
}

/** postgres.js renvoie parfois un tableau d'énumérations sous forme de texte « {member,crc} ». */
function parseArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === "string") return v.replace(/^\{|\}$/g, "").split(",").filter(Boolean);
  return [];
}

export async function getAccount(db: Db, id: string) {
  const [row] = await listAccounts(db, { id });
  if (!row) throw new AppError(404, "NOT_FOUND", "Compte introuvable.");
  const [identity] = await db.execute<{
    last_name: string | null;
    first_name: string | null;
    phone: string | null;
    customer_number_enc: string | null;
    customer_verified_at: Date | null;
  }>(sql`SELECT last_name, first_name, phone, customer_number_enc, customer_verified_at FROM private_identity WHERE account_id = ${id}`);
  const [counts] = await db.execute<{ orders: number; open_reports_against: number; blocked_by: number }>(sql`
    SELECT
      (SELECT count(DISTINCT pa.interaction_id)::int FROM participation pa JOIN group_order go ON go.interaction_id = pa.interaction_id WHERE pa.account_id = ${id}) AS orders,
      (SELECT count(*)::int FROM message_report r JOIN conversation_message m ON m.id = r.message_id
         WHERE m.author_id = ${id} AND r.handled_at IS NULL) AS open_reports_against,
      (SELECT count(*)::int FROM block WHERE blocked_id = ${id}) AS blocked_by`);
  const trust = (await trustCounters(db, [id], new Date())).get(id)!;
  return {
    ...row,
    identity: identity
      ? {
          lastName: identity.last_name,
          firstName: identity.first_name,
          phone: identity.phone,
          customerNumber: identity.customer_number_enc ? decrypt(identity.customer_number_enc) : null,
          customerVerified: identity.customer_verified_at !== null,
        }
      : null,
    counts: { orders: counts!.orders, openReportsAgainst: counts!.open_reports_against, blockedBy: counts!.blocked_by, ...trust },
    history: await auditFor(db, "account", id),
  };
}

/** Décisions possibles selon le statut actuel. Un compte anonymisé ne change plus. */
const TRANSITIONS: Record<AccountStatus, AccountStatus[]> = {
  pending: ["validated", "refused"],
  validated: ["suspended", "banned"],
  suspended: ["validated", "banned"],
  refused: ["validated"],
  banned: ["validated"],
  anonymized: [],
};
const ACCOUNT_EVENT: Partial<Record<AccountStatus, "account_validated" | "account_refused" | "account_suspended" | "account_banned">> = {
  validated: "account_validated",
  refused: "account_refused",
  suspended: "account_suspended",
  banned: "account_banned",
};

export function allowedAccountDecisions(status: AccountStatus): AccountStatus[] {
  return TRANSITIONS[status];
}

export async function decideAccount(c: AdminCtx, id: string, status: AccountStatus, reason: string | undefined): Promise<void> {
  assertCrc(c.actor);
  if (id === c.actor.accountId) throw new AppError(409, "SELF_DECISION", "Vous ne pouvez pas changer le statut de votre propre compte.");
  if (status !== "validated" && (!reason || reason.trim().length < 5))
    throw new AppError(422, "REASON_REQUIRED", "Indiquez un motif (5 caractères au moins) : il est gardé au journal et envoyé au membre.");
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const [a] = await tx.select().from(account).where(eq(account.id, id)).for("update");
    if (!a) throw new AppError(404, "NOT_FOUND", "Compte introuvable.");
    if (!TRANSITIONS[a.status].includes(status))
      throw new AppError(409, "INVALID_TRANSITION", `Impossible de passer un compte de « ${a.status} » à « ${status} ».`);
    await tx
      .update(account)
      .set({ status, validatedAt: status === "validated" ? (a.validatedAt ?? now) : a.validatedAt, version: sql`${account.version} + 1` })
      .where(eq(account.id, id));
    if (status !== "validated") await tx.update(session).set({ revokedAt: now }).where(and(eq(session.accountId, id), isNull(session.revokedAt)));
    await log(c, tx, "account", id, "set_status", { status: a.status }, { status }, reason?.trim() || null);
    if (status === "suspended" || status === "banned" || status === "refused")
      await recordDecision(tx, { kind: `account_${status}`, subjectId: id, entityType: "account", entityId: id, reason: reason!.trim(), decidedBy: c.actor.accountId, now });
    const event = ACCOUNT_EVENT[status];
    if (event) await notify(tx, [id], event, { payload: { reason: status === "validated" ? null : reason?.trim(), reactivated: a.status !== "pending" } });
  });
}

/**
 * Le CRC confirme (ou retire) le numéro client Équidéos déclaré à l'inscription.
 * Le badge « Client Équidéos » n'ouvre aucun droit ; il n'est jamais montré aux autres membres.
 */
export async function setCustomerVerified(c: AdminCtx, id: string, verified: boolean, reason: string | undefined): Promise<void> {
  assertCrc(c.actor);
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const [row] = await tx.select().from(privateIdentity).where(eq(privateIdentity.accountId, id)).for("update");
    if (!row) throw new AppError(404, "NOT_FOUND", "Compte introuvable.");
    if (verified && !row.customerNumberEnc)
      throw new AppError(409, "NO_CUSTOMER_NUMBER", "Ce membre n'a pas indiqué de numéro client.");
    if (!verified && (!reason || reason.trim().length < 5))
      throw new AppError(422, "REASON_REQUIRED", "Indiquez un motif (5 caractères au moins).");
    const before = row.customerVerifiedAt !== null;
    if (before === verified) return;
    await tx.update(privateIdentity).set({ customerVerifiedAt: verified ? now : null }).where(eq(privateIdentity.accountId, id));
    await log(c, tx, "account", id, verified ? "customer_verified" : "customer_unverified", { customerVerified: before }, { customerVerified: verified }, reason?.trim() || null);
  });
}

/* ───────────── Signalements ───────────── */

export async function listReports(db: Db, opts: { open: boolean }) {
  const rows = await db.execute<{
    id: string;
    created_at: Date;
    reason: string;
    handled_at: Date | null;
    decision: string | null;
    message_id: string;
    body: string;
    hidden_at: Date | null;
    message_at: Date;
    author_id: string;
    author: string;
    reporter: string;
    order_id: string;
    ec_code: string | null;
    service: string;
    reports_on_message: number;
  }>(sql`
    SELECT r.id, r.created_at, r.reason, r.handled_at, r.decision, m.id AS message_id, m.body, m.hidden_at, m.created_at AS message_at,
           m.author_id, pa.pseudo AS author, pr.pseudo AS reporter, cv.interaction_id AS order_id, go.ec_code, i.service,
           (SELECT count(*)::int FROM message_report r2 WHERE r2.message_id = m.id) AS reports_on_message
    FROM message_report r
    JOIN conversation_message m ON m.id = r.message_id
    JOIN conversation cv ON cv.id = m.conversation_id
    JOIN interaction i ON i.id = cv.interaction_id
    LEFT JOIN group_order go ON go.interaction_id = cv.interaction_id
    JOIN profile pa ON pa.account_id = m.author_id
    JOIN profile pr ON pr.account_id = r.reporter_id
    WHERE ${opts.open ? sql`r.handled_at IS NULL` : sql`r.handled_at IS NOT NULL`}
    ORDER BY r.created_at ${opts.open ? sql`ASC` : sql`DESC`}
    LIMIT 200`);
  return rows.map((r) => ({
    id: r.id,
    createdAt: new Date(r.created_at).toISOString(),
    reason: r.reason,
    handledAt: r.handled_at ? new Date(r.handled_at).toISOString() : null,
    decision: r.decision,
    message: { id: r.message_id, body: r.body, hidden: r.hidden_at !== null, createdAt: new Date(r.message_at).toISOString() },
    author: { id: r.author_id, pseudo: r.author },
    reporter: r.reporter,
    service: r.service,
    order: { id: r.order_id, ecCode: r.ec_code },
    reportsOnMessage: r.reports_on_message,
  }));
}

/** Masquer le message (tous ses signalements sont traités) ou classer ce signalement sans suite. */
export async function decideReport(c: AdminCtx, reportId: string, decision: "hide" | "dismiss", reason: string): Promise<void> {
  assertCrc(c.actor);
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const [r] = await tx.select().from(messageReport).where(eq(messageReport.id, reportId)).for("update");
    if (!r) throw new AppError(404, "NOT_FOUND", "Signalement introuvable.");
    if (r.handledAt) throw new AppError(409, "ALREADY_HANDLED", "Ce signalement a déjà été traité.");
    if (decision === "hide") {
      await hideMessage(tx, c.actor.accountId, r.messageId, reason, now);
    } else {
      await tx.update(messageReport).set({ handledAt: now, handledBy: c.actor.accountId, decision: "dismissed" }).where(eq(messageReport.id, reportId));
      await log(c, tx, "conversation_message", r.messageId, "report_dismissed", null, null, reason);
    }
  });
}

/* ───────────── Commandes groupées ───────────── */

export async function listOrders(db: Db, opts: { status?: GroupOrderStatus; q?: string }) {
  const q = opts.q?.trim().toUpperCase().replace(/^EC-?/, "");
  const rows = await db.execute<{
    id: string;
    ec_code: string;
    status: GroupOrderStatus;
    name: string;
    department: string;
    zone: string;
    threshold_cents: number;
    total_cents: number;
    placed_cents: number;
    paid_cents: number;
    participant_count: number;
    deadline_at: Date;
    initiator: string;
    receiver: string;
    forced_closed_at: Date | null;
  }>(sql`
    SELECT go.interaction_id AS id, go.ec_code, go.status, c.name, c.department, z.code AS zone, go.threshold_cents, go.total_cents,
           go.placed_cents, go.paid_cents, go.participant_count, i.deadline_at, pi.pseudo AS initiator, pr.pseudo AS receiver, go.forced_closed_at
    FROM group_order go
    JOIN interaction i ON i.id = go.interaction_id
    JOIN commune c ON c.insee = i.commune_insee
    JOIN delivery_zone z ON z.id = go.zone_id
    JOIN profile pi ON pi.account_id = i.initiator_id
    JOIN profile pr ON pr.account_id = go.receiver_id
    WHERE go.status <> 'draft'
      ${opts.status ? sql`AND go.status = ${opts.status}` : sql``}
      ${q ? sql`AND (go.ec_code ILIKE ${"%" + q + "%"} OR c.name ILIKE ${"%" + (opts.q ?? "").trim() + "%"} OR go.delivery_postal_code = ${(opts.q ?? "").trim()})` : sql``}
    ORDER BY i.deadline_at DESC
    LIMIT 200`);
  return rows.map((r) => ({
    id: r.id,
    ecCode: r.ec_code,
    status: r.status,
    commune: `${r.name} (${r.department})`,
    zone: r.zone,
    thresholdCents: r.threshold_cents,
    totals: { totalCents: r.total_cents, placedCents: r.placed_cents, paidCents: r.paid_cents },
    participantCount: r.participant_count,
    deadlineAt: new Date(r.deadline_at).toISOString(),
    initiator: r.initiator,
    receiver: r.receiver,
    forcedClosed: r.forced_closed_at !== null,
  }));
}

export const ORDER_STATUSES = GROUP_ORDER_STATUSES;

/**
 * Fiche complète d'une commande pour le CRC, montants individuels compris (nécessaires pour regrouper
 * les commandes par identifiant EC). Chaque consultation est tracée avec son motif.
 */
export async function getOrderForCrc(c: AdminCtx, id: string, reason: string) {
  assertCrc(c.actor);
  if (reason.trim().length < 5) throw new AppError(422, "REASON_REQUIRED", "Indiquez le motif de la consultation (5 caractères au moins).");
  const order = await loadOrder(c.db, id);
  if (!order || order.status === "draft") throw new AppError(404, "NOT_FOUND", "Commande introuvable.");
  const participants = await c.db.execute<{
    account_id: string;
    pseudo: string;
    email: string;
    status: ParticipationStatus;
    estimate_cents: number;
    joined_at: Date;
    placed_at: Date | null;
    paid_at: Date | null;
    ended_at: Date | null;
    end_reason: string | null;
  }>(sql`
    SELECT pa.account_id, p.pseudo, a.email, pa.status, g.estimate_cents, pa.joined_at, g.placed_at, g.paid_at, pa.ended_at, pa.end_reason
    FROM participation pa
    JOIN group_order_participation g ON g.participation_id = pa.id
    JOIN profile p ON p.account_id = pa.account_id
    JOIN account a ON a.id = pa.account_id
    WHERE pa.interaction_id = ${id}
    ORDER BY pa.joined_at`);
  await c.db.transaction((tx) => log(c, tx, "group_order", id, "crc_view_details", null, null, reason.trim()));
  const [summary] = await listOrders(c.db, { q: order.ecCode });
  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  return {
    ...summary!,
    description: order.description,
    deliveryPostalCode: order.deliveryPostalCode,
    cancelReason: order.cancelReason,
    participants: participants.map((p) => ({
      accountId: p.account_id,
      pseudo: p.pseudo,
      email: p.email,
      isInitiator: p.account_id === order.initiatorId,
      isReceiver: p.account_id === order.receiverId,
      status: p.status,
      estimateCents: p.estimate_cents,
      joinedAt: iso(p.joined_at),
      placedAt: iso(p.placed_at),
      paidAt: iso(p.paid_at),
      endedAt: iso(p.ended_at),
      endReason: p.end_reason,
    })),
    history: await auditFor(c.db, "group_order", id),
  };
}

/* ───────────── Journal ───────────── */

export async function auditFor(db: Db, entityType: string, entityId: string) {
  const rows = await db.execute<{ at: Date; actor_role: string; actor: string | null; action: string; before: unknown; after: unknown; reason: string | null }>(sql`
    SELECT l.at, l.actor_role, p.pseudo AS actor, l.action, l.before, l.after, l.reason
    FROM audit_log l LEFT JOIN profile p ON p.account_id = l.actor_id
    WHERE l.entity_type = ${entityType} AND l.entity_id = ${entityId}
    ORDER BY l.id DESC LIMIT 100`);
  return rows.map((r) => ({ at: new Date(r.at).toISOString(), actorRole: r.actor_role, actor: r.actor, action: r.action, before: r.before, after: r.after, reason: r.reason }));
}
