/**
 * Balayage des échéances (toutes les 5 minutes). Chaque étape est idempotente : relancée, elle ne fait rien de plus.
 * Toutes les dates sont comparées à l'heure de Paris.
 */
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import {
  AUTO_TERMINATE_DAYS,
  EXTENSION_REMINDER_HOURS,
  FORCED_CLOSE_AFTER_DAYS,
  REMINDER_AFTER_DAYS,
  REMINDER_BEFORE_DAYS,
  addDaysYmd,
  parisYmd,
  startOfParisDay,
} from "@equideos/shared";
import { deadlineExtension, deadlineExtensionVote, groupOrder, interaction, participation } from "../db/schema";
import type { Db, Tx } from "../db/client";
import { audit } from "../services/audit";
import { crcAccounts, notify } from "../services/notify";
import { closeOrder, revokePendingProposals } from "../services/group-orders/commands";
import { postSystemMessage } from "../services/conversations";
import { relaySweep, type RelaySweepReport } from "./relay-sweep";
import { helpSweep, type HelpSweepReport } from "./help-sweep";
import { foalSweep, type FoalSweepReport } from "./foal-sweep";
import { activeParticipantIds, computeTotals, loadOrderForUpdate, recompute, type OrderRow } from "../services/group-orders/core";

const DAY = 86_400_000;

export interface SweepReport {
  expired: number;
  ordering: number;
  remindersBefore: number;
  remindersEve: number;
  remindersAfter: number;
  remindersExtension: number;
  forcedClosed: number;
  terminated: number;
  relay?: RelaySweepReport;
  help?: HelpSweepReport;
  foal?: FoalSweepReport;
}

async function ids(db: Db, where: ReturnType<typeof sql>): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(sql`
    SELECT go.interaction_id AS id FROM group_order go JOIN interaction i ON i.id = go.interaction_id WHERE ${where}`);
  return rows.map((r) => r.id);
}

async function participantsWithStatus(tx: Tx, interactionId: string, statuses: ("interested" | "placed" | "paid")[]): Promise<string[]> {
  const rows = await tx
    .select({ accountId: participation.accountId })
    .from(participation)
    .where(and(eq(participation.interactionId, interactionId), inArray(participation.status, statuses)));
  return rows.map((r) => r.accountId);
}

const systemAudit = (tx: Tx, order: OrderRow, action: string, before: unknown, after: unknown) =>
  audit(tx, { actorId: null, actorRole: "system", entityType: "group_order", entityId: order.interactionId, action, before, after });

/** Date limite atteinte : Recherche → Expirée, Franco atteint → Commandes en cours. */
async function handleDeadlines(db: Db, now: Date, r: SweepReport) {
  for (const id of await ids(db, sql`go.status IN ('seeking', 'franco_reached') AND i.deadline_at < ${now.toISOString()}::timestamptz`)) {
    await db.transaction(async (tx) => {
      const order = await loadOrderForUpdate(tx, id);
      if (!order || order.deadlineAt.getTime() >= now.getTime()) return;
      const payload = { ecCode: order.ecCode };
      if (order.status === "seeking") {
        const paid = await participantsWithStatus(tx, id, ["paid"]);
        const others = await participantsWithStatus(tx, id, ["interested", "placed"]);
        await closeOrder(tx, order, "expired", now, "order_expired");
        await recompute(tx, { ...order, status: "expired" }, now, null);
        await systemAudit(tx, order, "expire", { status: "seeking" }, { status: "expired" });
        await postSystemMessage(tx, id, "Date limite passée sans atteindre le franco : la commande groupée a expiré.", now);
        await notify(tx, others, "expired", { interactionId: id, payload });
        // Décision du 17/12 : ceux qui ont déjà réglé reçoivent une proposition de solution avec le CRC.
        await notify(tx, paid, "expired_paid", { interactionId: id, payload });
        r.expired++;
      } else if (order.status === "franco_reached") {
        await tx.update(groupOrder).set({ status: "ordering" }).where(eq(groupOrder.interactionId, id));
        await tx
          .update(deadlineExtension)
          .set({ status: "rejected", decidedAt: now })
          .where(and(eq(deadlineExtension.interactionId, id), eq(deadlineExtension.status, "pending")));
        await revokePendingProposals(tx, id, now);
        await systemAudit(tx, order, "deadline_reached", { status: "franco_reached" }, { status: "ordering" });
        await postSystemMessage(tx, id, "Date limite atteinte : les inscriptions sont closes. Pensez à déclarer votre commande passée, puis réglée.", now);
        await notify(tx, await activeParticipantIds(tx, id), "deadline_reached", { interactionId: id, payload });
        await recompute(tx, { ...order, status: "ordering" }, now, null);
        r.ordering++;
      }
    });
  }
}

async function handleReminders(db: Db, now: Date, r: SweepReport) {
  // J-15 : seulement si la commande a été publiée plus de 15 jours avant la date limite.
  for (const id of await ids(
    db,
    sql`go.status IN ('seeking', 'franco_reached') AND i.deadline_at >= ${now.toISOString()}::timestamptz
        AND i.deadline_at - interval '${sql.raw(String(REMINDER_BEFORE_DAYS))} days' <= ${now.toISOString()}::timestamptz
        AND i.published_at <= i.deadline_at - interval '${sql.raw(String(REMINDER_BEFORE_DAYS))} days'`,
  )) {
    r.remindersBefore += await notify(db, await activeParticipantIds(db, id), "reminder_j15", {
      interactionId: id,
      dedupe: (a) => `j15:${id}:${a}`,
    });
  }

  // Veille de la date limite : participants encore « intéressés » quand le franco est atteint.
  for (const id of await ids(db, sql`go.status = 'franco_reached' AND i.deadline_at >= ${now.toISOString()}::timestamptz`)) {
    const [row] = await db.select({ deadlineAt: interaction.deadlineAt }).from(interaction).where(eq(interaction.id, id));
    const eveStart = startOfParisDay(addDaysYmd(parisYmd(row!.deadlineAt), -1));
    if (now.getTime() < eveStart.getTime()) continue;
    r.remindersEve += await notify(db, await participantsWithStatus(db, id, ["interested"]), "reminder_eve", {
      interactionId: id,
      dedupe: (a) => `eve:${id}:${a}`,
    });
  }

  // Report en cours : rappel 48 h avant la date limite à ceux qui n'ont pas voté.
  const exts = await db
    .select({ ext: deadlineExtension, initiatorId: interaction.initiatorId })
    .from(deadlineExtension)
    .innerJoin(interaction, eq(interaction.id, deadlineExtension.interactionId))
    .where(and(eq(deadlineExtension.status, "pending"), sql`${interaction.deadlineAt} - interval '${sql.raw(String(EXTENSION_REMINDER_HOURS))} hours' < ${now.toISOString()}::timestamptz`));
  for (const { ext, initiatorId } of exts) {
    const voted = (await db.select({ a: deadlineExtensionVote.accountId }).from(deadlineExtensionVote).where(eq(deadlineExtensionVote.extensionId, ext.id))).map((v) => v.a);
    const waiting = (await activeParticipantIds(db, ext.interactionId)).filter((a) => a !== initiatorId && !voted.includes(a));
    r.remindersExtension += await notify(db, waiting, "extension_reminder", { interactionId: ext.interactionId, dedupe: (a) => `ext:${ext.id}:${a}` });
  }

  // J+15 : ceux qui n'ont pas déclaré leur commande passée ou réglée.
  for (const id of await ids(db, sql`go.status = 'ordering' AND i.deadline_at + interval '${sql.raw(String(REMINDER_AFTER_DAYS))} days' <= ${now.toISOString()}::timestamptz`)) {
    r.remindersAfter += await notify(db, await participantsWithStatus(db, id, ["interested", "placed"]), "reminder_declare", {
      interactionId: id,
      dedupe: (a) => `after15:${id}:${a}`,
    });
  }
}

/** J+30 : clôture forcée, lignes muettes en « non déclaré », CRC prévenu. */
async function handleForcedClose(db: Db, now: Date, r: SweepReport) {
  for (const id of await ids(db, sql`go.status = 'ordering' AND i.deadline_at + interval '${sql.raw(String(FORCED_CLOSE_AFTER_DAYS))} days' <= ${now.toISOString()}::timestamptz`)) {
    await db.transaction(async (tx) => {
      const order = await loadOrderForUpdate(tx, id);
      if (!order || order.status !== "ordering") return;
      const silent = await participantsWithStatus(tx, id, ["interested", "placed"]);
      await tx
        .update(participation)
        .set({ status: "undeclared", endedAt: now, endReason: "forced_close" })
        .where(and(eq(participation.interactionId, id), inArray(participation.status, ["interested", "placed"])));
      await tx.update(groupOrder).set({ status: "completed", completedAt: now, forcedClosedAt: now }).where(eq(groupOrder.interactionId, id));
      await recompute(tx, { ...order, status: "completed" }, now, null);
      await systemAudit(tx, order, "forced_close", { status: "ordering", silent: silent.length }, { status: "completed" });
      await notify(tx, silent, "forced_closed", { interactionId: id, payload: { ecCode: order.ecCode } });
      await notify(tx, await crcAccounts(tx), "crc_forced_close", { interactionId: id, payload: { ecCode: order.ecCode, undeclared: silent.length } });
      r.forcedClosed++;
    });
  }
}

/** Livraison + 7 jours : Terminée. */
async function handleTermination(db: Db, now: Date, r: SweepReport) {
  const limit = new Date(now.getTime() - AUTO_TERMINATE_DAYS * DAY);
  const due = await db
    .select({ id: groupOrder.interactionId })
    .from(groupOrder)
    .where(and(eq(groupOrder.status, "delivered"), lt(groupOrder.deliveredAt, limit), isNull(groupOrder.terminatedAt)));
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      const order = await loadOrderForUpdate(tx, id);
      if (!order || order.status !== "delivered") return;
      await tx.update(groupOrder).set({ status: "terminated", terminatedAt: now }).where(eq(groupOrder.interactionId, id));
      await tx.update(interaction).set({ closedAt: now }).where(eq(interaction.id, id));
      await systemAudit(tx, order, "terminate_auto", { status: "delivered" }, { status: "terminated" });
      r.terminated++;
    });
  }
}

export async function sweep(db: Db, now: Date = new Date()): Promise<SweepReport> {
  const r: SweepReport = { expired: 0, ordering: 0, remindersBefore: 0, remindersEve: 0, remindersAfter: 0, remindersExtension: 0, forcedClosed: 0, terminated: 0 };
  await handleDeadlines(db, now, r);
  await handleReminders(db, now, r);
  await handleForcedClose(db, now, r);
  await handleTermination(db, now, r);
  r.relay = await relaySweep(db, now);
  r.help = await helpSweep(db, now);
  r.foal = await foalSweep(db, now);
  return r;
}

/** Contrôle nocturne : chaque cumul stocké doit égaler la somme réelle des participations. */
export async function checkTotals(db: Db, now: Date = new Date()): Promise<string[]> {
  const orders = await db.select().from(groupOrder).where(inArray(groupOrder.status, ["draft", "seeking", "franco_reached", "ordering", "completed"]));
  const mismatches: string[] = [];
  for (const o of orders) {
    const t = await computeTotals(db, o.interactionId);
    if (t.totalCents !== o.totalCents || t.placedCents !== o.placedCents || t.paidCents !== o.paidCents || t.participantCount !== o.participantCount)
      mismatches.push(o.interactionId);
  }
  if (mismatches.length)
    await notify(db, await crcAccounts(db), "crc_totals_mismatch", { payload: { orders: mismatches }, dedupe: (a) => `totals:${parisYmd(now)}:${a}` });
  return mismatches;
}
