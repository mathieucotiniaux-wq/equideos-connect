/**
 * Signalement d'une annonce (relais, dépannage, Adopt my foal) au service client. Un membre qui voit l'annonce,
 * sans en être l'auteur, la signale une fois avec un motif. Le CRC retire l'annonce (dépannage, Adopt my foal)
 * ou classe sans suite ; pour un relais, il contacte les membres par téléphone. Rien n'est effacé.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { POST_REPORT_REASON_LABELS, type PostReportReason } from "@equideos/shared";
import { interaction, interactionReport } from "../db/schema";
import type { Db } from "../db/client";
import { AppError } from "../lib/errors";
import type { Actor } from "./actor";
import { assertCrc, type AdminCtx } from "./admin";
import { audit } from "./audit";
import { crcAccounts, notify } from "./notify";
import { getFoalView } from "./foal/queries";
import { getHelpView } from "./help/queries";
import { getRelayView } from "./relays/queries";
import { moderateHelp } from "./help/commands";
import { removeFoal } from "./foal/commands";

const REPORTABLE = ["relay", "help", "adopt_my_foal"] as const;
type Reportable = (typeof REPORTABLE)[number];
const notFound = () => new AppError(404, "NOT_FOUND", "Cette annonce n'existe pas ou n'est plus visible.");

export async function reportPost(c: { db: Db; actor: Actor; now?: Date; requestId?: string }, id: string, reason: PostReportReason, note?: string): Promise<void> {
  const now = c.now ?? new Date();
  const [i] = await c.db.select({ service: interaction.service, initiatorId: interaction.initiatorId }).from(interaction).where(eq(interaction.id, id));
  if (!i || !REPORTABLE.includes(i.service as Reportable)) throw notFound();
  if (i.initiatorId === c.actor.accountId) throw new AppError(409, "OWN_POST", "Vous ne pouvez pas signaler votre propre annonce.");
  // Seul un membre qui voit l'annonce peut la signaler (les vues renvoient 404 sinon).
  const view = i.service === "relay" ? getRelayView : i.service === "help" ? getHelpView : getFoalView;
  await view(c.db, c.actor, id, now);
  await c.db.transaction(async (tx) => {
    const res = await tx
      .insert(interactionReport)
      .values({ interactionId: id, reporterId: c.actor.accountId, reason, note: note || null, createdAt: now })
      .onConflictDoNothing()
      .returning({ id: interactionReport.id });
    if (!res.length) throw new AppError(409, "ALREADY_REPORTED", "Vous avez déjà signalé cette annonce. Le service client s'en occupe.");
    await audit(tx, { actorId: c.actor.accountId, actorRole: "member", entityType: "interaction", entityId: id, action: "post_reported", before: null, after: { reason }, reason: note ?? null, requestId: c.requestId ?? null });
    await notify(tx, await crcAccounts(tx), "crc_post_reported", { interactionId: id, payload: { service: i.service, reason: POST_REPORT_REASON_LABELS[reason] } });
  });
}

export async function listPostReports(db: Db, opts: { open: boolean }) {
  const rows = await db.execute<{
    id: string;
    interaction_id: string;
    service: Reportable;
    reason: PostReportReason;
    note: string | null;
    created_at: Date;
    handled_at: Date | null;
    decision: string | null;
    decision_reason: string | null;
    reporter: string;
    author_id: string;
    author: string;
    commune: string;
    department: string;
    title: string | null;
    text: string | null;
    open: boolean;
    reports: number;
  }>(sql`
    SELECT r.id, r.interaction_id, i.service, r.reason, r.note, r.created_at, r.handled_at, r.decision, r.decision_reason,
           pr.pseudo AS reporter, i.initiator_id AS author_id, pa.pseudo AS author, c.name AS commune, c.department,
           coalesce(h.product, CASE f.kind WHEN 'orphan' THEN 'Poulain orphelin' WHEN 'mare' THEN 'Poulinière à prêter' END, 'Demande de relais') AS title,
           coalesce(h.description, f.description, rr.description) AS text,
           coalesce(h.status = 'open' OR h.status = 'pending_review', f.status = 'open', i.closed_at IS NULL) AS open,
           (SELECT count(*)::int FROM interaction_report r2 WHERE r2.interaction_id = r.interaction_id) AS reports
    FROM interaction_report r
    JOIN interaction i ON i.id = r.interaction_id
    JOIN commune c ON c.insee = i.commune_insee
    JOIN profile pr ON pr.account_id = r.reporter_id
    JOIN profile pa ON pa.account_id = i.initiator_id
    LEFT JOIN help_post h ON h.interaction_id = i.id
    LEFT JOIN foal_post f ON f.interaction_id = i.id
    LEFT JOIN relay_request rr ON rr.interaction_id = i.id
    WHERE ${opts.open ? sql`r.handled_at IS NULL` : sql`r.handled_at IS NOT NULL`}
    ORDER BY r.created_at ${opts.open ? sql`ASC` : sql`DESC`}
    LIMIT 200`);
  return rows.map((r) => ({
    id: r.id,
    interactionId: r.interaction_id,
    service: r.service,
    reason: r.reason,
    reasonLabel: POST_REPORT_REASON_LABELS[r.reason] ?? r.reason,
    note: r.note,
    createdAt: new Date(r.created_at).toISOString(),
    handledAt: r.handled_at ? new Date(r.handled_at).toISOString() : null,
    decision: r.decision,
    decisionReason: r.decision_reason,
    reporter: r.reporter,
    author: { id: r.author_id, pseudo: r.author },
    commune: `${r.commune} (${r.department})`,
    title: r.title,
    text: r.text,
    open: r.open,
    canRemove: r.service !== "relay" && r.open,
    reports: Number(r.reports),
  }));
}

/**
 * Retirer l'annonce (tous ses signalements en cours sont alors traités) ou classer ce signalement sans suite.
 * Le retrait passe par la modération du service concerné : motif envoyé à l'auteur, photos effacées.
 */
export async function decidePostReport(c: AdminCtx, reportId: string, decision: "remove" | "dismiss", reason: string): Promise<void> {
  assertCrc(c.actor);
  const now = c.now ?? new Date();
  const [r] = await c.db.select().from(interactionReport).where(eq(interactionReport.id, reportId));
  if (!r) throw new AppError(404, "NOT_FOUND", "Signalement introuvable.");
  if (r.handledAt) throw new AppError(409, "ALREADY_HANDLED", "Ce signalement a déjà été traité.");
  const [i] = await c.db.select({ service: interaction.service }).from(interaction).where(eq(interaction.id, r.interactionId));
  if (decision === "remove") {
    if (i!.service === "help") {
      const [h] = await c.db.execute<{ status: string }>(sql`SELECT status FROM help_post WHERE interaction_id = ${r.interactionId}`);
      await moderateHelp(c, r.interactionId, h?.status === "pending_review" ? "refuse" : "remove", reason);
    } else if (i!.service === "adopt_my_foal") await removeFoal(c, r.interactionId, reason);
    else throw new AppError(422, "REMOVE_NOT_AVAILABLE", "Une demande de relais ne se retire pas depuis le back-office : appelez les membres concernés, puis classez le signalement.");
  }
  await c.db.transaction(async (tx) => {
    const where = decision === "remove" ? and(eq(interactionReport.interactionId, r.interactionId), isNull(interactionReport.handledAt)) : eq(interactionReport.id, reportId);
    await tx
      .update(interactionReport)
      .set({ handledAt: now, handledBy: c.actor.accountId, decision: decision === "remove" ? "removed" : "dismissed", decisionReason: reason })
      .where(where);
    await audit(tx, {
      actorId: c.actor.accountId,
      actorRole: "crc",
      entityType: "interaction",
      entityId: r.interactionId,
      action: decision === "remove" ? "post_report_removed" : "post_report_dismissed",
      before: null,
      after: null,
      reason,
      requestId: c.requestId ?? null,
    });
  });
}
