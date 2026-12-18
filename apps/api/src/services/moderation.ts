/**
 * Décisions de modération et contestations (CGU « Contester une décision », DSA art. 17 et 20).
 * Chaque décision du CRC qui touche un membre est enregistrée ici, dans la même transaction que la décision.
 * Le membre la conteste dans l'app (ou par e-mail / téléphone, saisi par le CRC) pendant 6 mois ; une autre
 * personne du CRC que celle qui a décidé réexamine et répond avec un motif.
 */
import { and, eq, sql } from "drizzle-orm";
import { CONTEST_WINDOW_MONTHS, MODERATION_KIND_LABELS, type ContestChannel, type ContestOutcome, type ModerationKind } from "@equideos/shared";
import { account, conversationMessage, moderationDecision, review } from "../db/schema";
import type { Db, Tx } from "../db/client";
import { AppError } from "../lib/errors";
import type { Actor } from "./actor";
import { assertCrc, type AdminCtx } from "./admin";
import { audit } from "./audit";
import { crcAccounts, notify } from "./notify";

interface Ctx {
  db: Db;
  actor: Actor;
  requestId?: string;
  now?: Date;
}

export function contestDeadline(decidedAt: Date): Date {
  const d = new Date(decidedAt);
  d.setUTCMonth(d.getUTCMonth() + CONTEST_WINDOW_MONTHS);
  return d;
}

export interface DecisionInput {
  kind: ModerationKind;
  subjectId: string;
  entityType: string;
  entityId: string;
  interactionId?: string | null;
  reason: string;
  decidedBy: string | null;
  now: Date;
}

/** À appeler dans la transaction de la décision elle-même. */
export async function recordDecision(tx: Tx, d: DecisionInput): Promise<string> {
  const [row] = await tx
    .insert(moderationDecision)
    .values({
      kind: d.kind,
      subjectId: d.subjectId,
      entityType: d.entityType,
      entityId: d.entityId,
      interactionId: d.interactionId ?? null,
      reason: d.reason.trim(),
      decidedBy: d.decidedBy,
      decidedAt: d.now,
      contestDeadlineAt: contestDeadline(d.now),
    })
    .returning({ id: moderationDecision.id });
  return row!.id;
}

type Row = typeof moderationDecision.$inferSelect;

function view(r: Row, now: Date) {
  const status = r.resolvedAt ? (r.outcome as ContestOutcome) : r.contestedAt ? "contested" : "decided";
  return {
    id: r.id,
    kind: r.kind as ModerationKind,
    label: MODERATION_KIND_LABELS[r.kind as ModerationKind] ?? r.kind,
    reason: r.reason,
    decidedAt: r.decidedAt.toISOString(),
    contestDeadlineAt: r.contestDeadlineAt.toISOString(),
    canContest: !r.contestedAt && now < r.contestDeadlineAt,
    status: status as "decided" | "contested" | ContestOutcome,
    contest: r.contestedAt
      ? { at: r.contestedAt.toISOString(), text: r.contestText!, channel: r.contestChannel as ContestChannel }
      : null,
    answer: r.resolvedAt ? { at: r.resolvedAt.toISOString(), outcome: r.outcome as ContestOutcome, reason: r.outcomeReason! } : null,
  };
}
export type MemberDecision = ReturnType<typeof view>;

/** Les décisions qui me concernent (les plus récentes d'abord). Accessible aussi à un compte suspendu. */
export async function listMyDecisions(db: Db, accountId: string, now: Date = new Date()): Promise<MemberDecision[]> {
  const rows = await db
    .select()
    .from(moderationDecision)
    .where(eq(moderationDecision.subjectId, accountId))
    .orderBy(sql`${moderationDecision.decidedAt} DESC`);
  return rows.map((r) => view(r, now));
}

async function lockDecision(tx: Tx, id: string): Promise<Row> {
  const [r] = await tx.select().from(moderationDecision).where(eq(moderationDecision.id, id)).for("update");
  if (!r) throw new AppError(404, "NOT_FOUND", "Décision introuvable.");
  return r;
}

async function openContest(tx: Tx, r: Row, text: string, channel: ContestChannel, recordedBy: string | null, now: Date) {
  if (r.contestedAt) throw new AppError(409, "ALREADY_CONTESTED", "Cette décision a déjà été contestée.");
  if (now >= r.contestDeadlineAt)
    throw new AppError(409, "CONTEST_CLOSED", `Le délai de contestation (${CONTEST_WINDOW_MONTHS} mois) est passé.`);
  await tx
    .update(moderationDecision)
    .set({ contestedAt: now, contestText: text.trim(), contestChannel: channel, contestRecordedBy: recordedBy })
    .where(eq(moderationDecision.id, r.id));
  await notify(tx, await crcAccounts(tx), "crc_moderation_contested", {
    interactionId: r.interactionId ?? undefined,
    payload: { label: MODERATION_KIND_LABELS[r.kind as ModerationKind], channel },
  });
}

/** Le membre conteste dans l'app. */
export async function contestDecision(c: Ctx, id: string, text: string): Promise<MemberDecision> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const r = await lockDecision(tx, id);
    if (r.subjectId !== c.actor.accountId) throw new AppError(404, "NOT_FOUND", "Décision introuvable.");
    await openContest(tx, r, text, "app", null, now);
    await audit(tx, { actorId: c.actor.accountId, actorRole: "member", entityType: "moderation_decision", entityId: id, action: "contest", reason: null, requestId: c.requestId ?? null });
    return view((await lockDecision(tx, id)), now);
  });
}

/** Le CRC saisit une contestation reçue par e-mail ou téléphone (compte fermé, membre sans l'app…). */
export async function recordContestForMember(c: AdminCtx, id: string, text: string, channel: "email" | "phone"): Promise<void> {
  assertCrc(c.actor);
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const r = await lockDecision(tx, id);
    await openContest(tx, r, text, channel, c.actor.accountId, now);
    await audit(tx, { actorId: c.actor.accountId, actorRole: "crc", entityType: "moderation_decision", entityId: id, action: "contest_recorded", after: { channel }, requestId: c.requestId ?? null });
  });
}

export interface ModerationAdminRow {
  id: string;
  kind: ModerationKind;
  label: string;
  reason: string;
  decidedAt: string;
  decidedBy: string | null;
  contestDeadlineAt: string;
  subject: { id: string; pseudo: string | null };
  contest: { at: string; text: string; channel: ContestChannel } | null;
  answer: { at: string; outcome: ContestOutcome; reason: string; by: string | null } | null;
  interactionId: string | null;
  /** Vrai si la personne connectée a pris la décision : elle ne peut pas la réexaminer. */
  ownDecision: boolean;
}

/** Back-office. open : contestations à traiter ; closed : contestations traitées ; all : toutes les décisions récentes. */
export async function listModeration(c: AdminCtx, state: "open" | "closed" | "all"): Promise<ModerationAdminRow[]> {
  assertCrc(c.actor);
  const where =
    state === "open"
      ? sql`d.contested_at IS NOT NULL AND d.resolved_at IS NULL`
      : state === "closed"
        ? sql`d.resolved_at IS NOT NULL`
        : sql`TRUE`;
  const order = state === "open" ? sql`d.contested_at ASC` : sql`coalesce(d.resolved_at, d.decided_at) DESC`;
  const rows = await c.db.execute<{
    id: string; kind: string; reason: string; decided_at: Date; decided_by: string | null; decided_by_pseudo: string | null;
    contest_deadline_at: Date; subject_id: string; subject_pseudo: string | null; contested_at: Date | null; contest_text: string | null;
    contest_channel: string | null; resolved_at: Date | null; outcome: string | null; outcome_reason: string | null;
    resolved_by_pseudo: string | null; interaction_id: string | null;
  }>(sql`
    SELECT d.id, d.kind, d.reason, d.decided_at, d.decided_by, pd.pseudo AS decided_by_pseudo, d.contest_deadline_at,
           d.subject_id, ps.pseudo AS subject_pseudo, d.contested_at, d.contest_text, d.contest_channel,
           d.resolved_at, d.outcome, d.outcome_reason, pr.pseudo AS resolved_by_pseudo, d.interaction_id
    FROM moderation_decision d
    LEFT JOIN profile ps ON ps.account_id = d.subject_id
    LEFT JOIN profile pd ON pd.account_id = d.decided_by
    LEFT JOIN profile pr ON pr.account_id = d.resolved_by
    WHERE ${where}
    ORDER BY ${order}
    LIMIT 200`);
  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as ModerationKind,
    label: MODERATION_KIND_LABELS[r.kind as ModerationKind] ?? r.kind,
    reason: r.reason,
    decidedAt: iso(r.decided_at)!,
    decidedBy: r.decided_by_pseudo,
    contestDeadlineAt: iso(r.contest_deadline_at)!,
    subject: { id: r.subject_id, pseudo: r.subject_pseudo },
    contest: r.contested_at ? { at: iso(r.contested_at)!, text: r.contest_text!, channel: r.contest_channel as ContestChannel } : null,
    answer: r.resolved_at ? { at: iso(r.resolved_at)!, outcome: r.outcome as ContestOutcome, reason: r.outcome_reason!, by: r.resolved_by_pseudo } : null,
    interactionId: r.interaction_id,
    ownDecision: r.decided_by === c.actor.accountId,
  }));
}

/** Effet concret d'une décision annulée. Les annonces fermées ne sont pas rouvertes : le membre peut republier. */
async function reverse(tx: Tx, r: Row, now: Date): Promise<void> {
  switch (r.kind as ModerationKind) {
    case "message_hidden":
      await tx.update(conversationMessage).set({ hiddenAt: null, hiddenBy: null, hiddenReason: null }).where(eq(conversationMessage.id, r.entityId));
      return;
    case "review_hidden":
      await tx.update(review).set({ hiddenAt: null, hiddenReason: null, reportDecision: "dismissed" }).where(eq(review.id, r.entityId));
      return;
    case "account_suspended":
    case "account_banned":
    case "account_refused": {
      const [a] = await tx.select().from(account).where(eq(account.id, r.subjectId)).for("update");
      if (!a) return;
      if (a.status === "anonymized") throw new AppError(409, "ACCOUNT_CLOSED", "Ce compte a été fermé et anonymisé : il ne peut plus être réactivé.");
      await tx
        .update(account)
        .set({ status: "validated", validatedAt: a.validatedAt ?? now, version: sql`${account.version} + 1` })
        .where(eq(account.id, r.subjectId));
      return;
    }
    default:
      return;
  }
}

/** Réexamen : maintenir ou annuler, avec un motif envoyé au membre. Jamais par la personne qui a décidé. */
export async function decideContestation(c: AdminCtx, id: string, outcome: ContestOutcome, reason: string): Promise<void> {
  assertCrc(c.actor);
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const r = await lockDecision(tx, id);
    if (!r.contestedAt) throw new AppError(409, "NOT_CONTESTED", "Cette décision n'est pas contestée.");
    if (r.resolvedAt) throw new AppError(409, "ALREADY_DECIDED", "Cette contestation a déjà été traitée.");
    if (r.decidedBy && r.decidedBy === c.actor.accountId)
      throw new AppError(409, "SAME_REVIEWER", "Vous avez pris cette décision : une autre personne du service client doit la réexaminer.");
    if (outcome === "reversed") await reverse(tx, r, now);
    await tx
      .update(moderationDecision)
      .set({ resolvedAt: now, resolvedBy: c.actor.accountId, outcome, outcomeReason: reason.trim() })
      .where(and(eq(moderationDecision.id, id)));
    await audit(tx, { actorId: c.actor.accountId, actorRole: "crc", entityType: "moderation_decision", entityId: id, action: `contest_${outcome}`, reason: reason.trim(), requestId: c.requestId ?? null });
    await notify(tx, [r.subjectId], "moderation_contest_decided", {
      interactionId: r.interactionId ?? undefined,
      payload: { label: MODERATION_KIND_LABELS[r.kind as ModerationKind], kind: r.kind, outcome, reason: reason.trim() },
    });
  });
}
