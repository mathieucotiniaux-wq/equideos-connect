/**
 * Avis entre membres (règles validées le 18/12, voir packages/shared/src/reviews.ts).
 * Les échanges qui ouvrent droit à un avis viennent de la vue SQL review_exchange (migration 0013).
 * Rien n'est effacé : un avis masqué par le CRC garde son texte et le motif.
 */
import { and, eq, sql } from "drizzle-orm";
import { REVIEW_DISPLAY_MONTHS, REVIEW_SERVICE_LABELS, REVIEW_WINDOW_DAYS, type ReviewService } from "@equideos/shared";
import { review } from "../db/schema";
import type { Db } from "../db/client";
import { AppError } from "../lib/errors";
import type { Actor } from "./actor";
import { assertCrc, type AdminCtx } from "./admin";
import { audit } from "./audit";
import { recordDecision } from "./moderation";
import { crcAccounts, notify } from "./notify";

const DAY = 86_400_000;
interface Ctx {
  db: Db;
  actor: Actor;
  now?: Date;
  requestId?: string | null;
}
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
const displaySince = (now: Date) => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - REVIEW_DISPLAY_MONTHS);
  return d;
};
/** Un avis est publié quand les deux ont écrit, ou à la fin de la période d'écriture. */
const publishedSql = (now: Date) => sql`coalesce(r.published_at, r.deadline_at) <= ${now.toISOString()}::timestamptz`;

/** Avis que le membre peut encore écrire (échanges aboutis depuis moins de 14 jours, sans avis de sa part). */
export async function listPendingReviews(db: Db, actor: Actor, now: Date = new Date()) {
  const since = new Date(now.getTime() - REVIEW_WINDOW_DAYS * DAY);
  const rows = await db.execute<{
    interaction_id: string;
    service: ReviewService;
    subject_id: string;
    pseudo: string;
    ended_at: Date;
    commune: string;
    they_wrote: boolean;
  }>(sql`
    SELECT x.interaction_id, x.service, x.subject_id, p.pseudo, x.ended_at, c.name AS commune,
           EXISTS (SELECT 1 FROM review o WHERE o.interaction_id = x.interaction_id AND o.author_id = x.subject_id AND o.subject_id = x.author_id) AS they_wrote
    FROM review_exchange x
    JOIN profile p ON p.account_id = x.subject_id
    JOIN account a ON a.id = x.subject_id
    JOIN interaction i ON i.id = x.interaction_id
    JOIN commune c ON c.insee = i.commune_insee
    WHERE x.author_id = ${actor.accountId} AND x.ended_at > ${since.toISOString()}::timestamptz AND a.status = 'validated'
      AND NOT EXISTS (SELECT 1 FROM review r WHERE r.interaction_id = x.interaction_id AND r.author_id = x.author_id AND r.subject_id = x.subject_id)
    ORDER BY x.ended_at ASC`);
  return rows.map((r) => ({
    interactionId: r.interaction_id,
    service: r.service,
    serviceLabel: REVIEW_SERVICE_LABELS[r.service],
    subject: { id: r.subject_id, pseudo: r.pseudo },
    commune: r.commune,
    endedAt: iso(r.ended_at)!,
    deadlineAt: new Date(new Date(r.ended_at).getTime() + REVIEW_WINDOW_DAYS * DAY).toISOString(),
    theyWrote: r.they_wrote,
  }));
}

export async function writeReview(c: Ctx, interactionId: string, subjectId: string, body: string): Promise<{ id: string; published: boolean }> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const [x] = await tx.execute<{ service: ReviewService; ended_at: Date }>(sql`
      SELECT service, ended_at FROM review_exchange
      WHERE interaction_id = ${interactionId} AND author_id = ${c.actor.accountId} AND subject_id = ${subjectId}`);
    if (!x) throw new AppError(404, "NOT_FOUND", "Vous ne pouvez laisser un avis qu'après un échange abouti avec ce membre.");
    const deadline = new Date(new Date(x.ended_at).getTime() + REVIEW_WINDOW_DAYS * DAY);
    if (deadline <= now) throw new AppError(409, "REVIEW_CLOSED", `Les avis se laissent dans les ${REVIEW_WINDOW_DAYS} jours qui suivent l'échange.`);
    const inserted = await tx
      .insert(review)
      .values({ interactionId, authorId: c.actor.accountId, subjectId, body: body.trim(), createdAt: now, deadlineAt: deadline })
      .onConflictDoNothing()
      .returning({ id: review.id });
    if (!inserted.length) throw new AppError(409, "ALREADY_REVIEWED", "Vous avez déjà laissé un avis pour cet échange.");
    const id = inserted[0]!.id;
    // L'autre a déjà écrit : les deux avis sont publiés ensemble.
    const other = await tx
      .update(review)
      .set({ publishedAt: now })
      .where(and(eq(review.interactionId, interactionId), eq(review.authorId, subjectId), eq(review.subjectId, c.actor.accountId)))
      .returning({ id: review.id });
    const published = other.length > 0;
    if (published) await tx.update(review).set({ publishedAt: now }).where(eq(review.id, id));
    await audit(tx, { actorId: c.actor.accountId, actorRole: "member", entityType: "review", entityId: id, action: "review_written", before: null, after: { interactionId, subjectId, published }, reason: null, requestId: c.requestId ?? null });
    if (published) await notify(tx, [subjectId, c.actor.accountId], "review_published", { interactionId, payload: { service: x.service } });
    else await notify(tx, [subjectId], "review_received", { interactionId, payload: { service: x.service, deadline: deadline.toISOString() } });
    return { id, published };
  });
}

/** Avis publiés sur un membre, 36 mois, hors avis masqués. Jamais de note : du texte seulement. */
export async function listMemberReviews(db: Db, subjectId: string, viewerId: string, now: Date = new Date()) {
  const rows = await db.execute<{
    id: string;
    service: ReviewService;
    author: string;
    body: string;
    ended_at: Date;
    published_at: Date;
    reply_body: string | null;
    reply_at: Date | null;
    reported_at: Date | null;
  }>(sql`
    SELECT r.id, x.service, p.pseudo AS author, r.body, x.ended_at, coalesce(r.published_at, r.deadline_at) AS published_at, r.reply_body, r.reply_at, r.reported_at
    FROM review r
    JOIN (SELECT DISTINCT interaction_id, service, ended_at FROM review_exchange) x ON x.interaction_id = r.interaction_id
    JOIN profile p ON p.account_id = r.author_id
    WHERE r.subject_id = ${subjectId} AND r.hidden_at IS NULL AND ${publishedSql(now)}
      AND coalesce(r.published_at, r.deadline_at) >= ${displaySince(now).toISOString()}::timestamptz
    ORDER BY coalesce(r.published_at, r.deadline_at) DESC
    LIMIT 100`);
  const isSubject = viewerId === subjectId;
  return rows.map((r) => ({
    id: r.id,
    service: r.service,
    serviceLabel: REVIEW_SERVICE_LABELS[r.service],
    author: r.author,
    body: r.body,
    exchangedAt: iso(r.ended_at)!,
    publishedAt: iso(r.published_at)!,
    reply: r.reply_body ? { body: r.reply_body, at: iso(r.reply_at)! } : null,
    canReply: isSubject && !r.reply_body,
    canReport: isSubject && !r.reported_at,
    reported: isSubject && r.reported_at !== null,
  }));
}

async function loadForSubject(c: Ctx, tx: Parameters<Parameters<Db["transaction"]>[0]>[0], id: string, now: Date) {
  const [r] = await tx.execute<{ id: string; subject_id: string; author_id: string; interaction_id: string; reply_body: string | null; reported_at: Date | null; hidden_at: Date | null; published: boolean }>(sql`
    SELECT r.id, r.subject_id, r.author_id, r.interaction_id, r.reply_body, r.reported_at, r.hidden_at, ${publishedSql(now)} AS published
    FROM review r WHERE r.id = ${id} FOR UPDATE`);
  // Seule la personne visée agit sur un avis publié ; pour les autres, il n'existe pas.
  if (!r || r.subject_id !== c.actor.accountId || !r.published || r.hidden_at) throw new AppError(404, "NOT_FOUND", "Cet avis n'existe pas ou n'est plus visible.");
  return r;
}

/** La personne visée répond une fois, publiquement, sous l'avis. */
export async function replyReview(c: Ctx, id: string, body: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const r = await loadForSubject(c, tx, id, now);
    if (r.reply_body) throw new AppError(409, "ALREADY_REPLIED", "Vous avez déjà répondu à cet avis.");
    await tx.update(review).set({ replyBody: body.trim(), replyAt: now }).where(eq(review.id, id));
    await audit(tx, { actorId: c.actor.accountId, actorRole: "member", entityType: "review", entityId: id, action: "review_replied", before: null, after: null, reason: null, requestId: c.requestId ?? null });
    await notify(tx, [r.author_id], "review_replied", { interactionId: r.interaction_id });
  });
}

/** La personne visée signale l'avis au CRC ; il reste visible jusqu'à la décision. */
export async function reportReview(c: Ctx, id: string, reason: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const r = await loadForSubject(c, tx, id, now);
    if (r.reported_at) throw new AppError(409, "ALREADY_REPORTED", "Vous avez déjà signalé cet avis. Le service client s'en occupe.");
    await tx.update(review).set({ reportedAt: now, reportReason: reason.trim() }).where(eq(review.id, id));
    await audit(tx, { actorId: c.actor.accountId, actorRole: "member", entityType: "review", entityId: id, action: "review_reported", before: null, after: null, reason, requestId: c.requestId ?? null });
    await notify(tx, await crcAccounts(tx), "crc_review_reported", { interactionId: r.interaction_id });
  });
}

/* ───────────── Back-office ───────────── */

export async function listReviewReports(db: Db, opts: { open: boolean }) {
  const rows = await db.execute<{
    id: string;
    service: ReviewService;
    body: string;
    reply_body: string | null;
    report_reason: string;
    reported_at: Date;
    report_handled_at: Date | null;
    report_decision: string | null;
    hidden_reason: string | null;
    author_id: string;
    author: string;
    subject_id: string;
    subject: string;
  }>(sql`
    SELECT r.id, x.service, r.body, r.reply_body, r.report_reason, r.reported_at, r.report_handled_at, r.report_decision, r.hidden_reason,
           r.author_id, pa.pseudo AS author, r.subject_id, ps.pseudo AS subject
    FROM review r
    JOIN (SELECT DISTINCT interaction_id, service FROM review_exchange) x ON x.interaction_id = r.interaction_id
    JOIN profile pa ON pa.account_id = r.author_id
    JOIN profile ps ON ps.account_id = r.subject_id
    WHERE r.reported_at IS NOT NULL AND ${opts.open ? sql`r.report_handled_at IS NULL` : sql`r.report_handled_at IS NOT NULL`}
    ORDER BY r.reported_at ${opts.open ? sql`ASC` : sql`DESC`}
    LIMIT 200`);
  return rows.map((r) => ({
    id: r.id,
    service: r.service,
    serviceLabel: REVIEW_SERVICE_LABELS[r.service],
    body: r.body,
    reply: r.reply_body,
    reportReason: r.report_reason,
    reportedAt: iso(r.reported_at)!,
    handledAt: iso(r.report_handled_at),
    decision: r.report_decision,
    hiddenReason: r.hidden_reason,
    author: { id: r.author_id, pseudo: r.author },
    subject: { id: r.subject_id, pseudo: r.subject },
  }));
}

/** Masquer l'avis (motif envoyé à son auteur) ou classer le signalement sans suite. */
export async function decideReviewReport(c: AdminCtx, id: string, decision: "hide" | "dismiss", reason: string): Promise<void> {
  assertCrc(c.actor);
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const [r] = await tx.select().from(review).where(eq(review.id, id)).for("update");
    if (!r || !r.reportedAt) throw new AppError(404, "NOT_FOUND", "Signalement introuvable.");
    if (r.reportHandledAt) throw new AppError(409, "ALREADY_HANDLED", "Ce signalement a déjà été traité.");
    await tx
      .update(review)
      .set({
        reportHandledAt: now,
        reportHandledBy: c.actor.accountId,
        reportDecision: decision === "hide" ? "hidden" : "dismissed",
        ...(decision === "hide" ? { hiddenAt: now, hiddenReason: reason } : {}),
      })
      .where(eq(review.id, id));
    await audit(tx, { actorId: c.actor.accountId, actorRole: "crc", entityType: "review", entityId: id, action: decision === "hide" ? "review_hidden" : "review_report_dismissed", before: null, after: null, reason, requestId: c.requestId ?? null });
    if (decision === "hide") {
      await recordDecision(tx, { kind: "review_hidden", subjectId: r.authorId, entityType: "review", entityId: id, interactionId: r.interactionId, reason, decidedBy: c.actor.accountId, now });
      await notify(tx, [r.authorId], "review_hidden", { interactionId: r.interactionId, payload: { reason } });
    }
  });
}
