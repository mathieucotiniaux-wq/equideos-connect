/**
 * Conversation de groupe d'une commande groupée (socle commun, réutilisable par les autres services).
 *
 * Qui lit : l'initiateur et les participants actifs (et « non déclaré » après une clôture forcée, la livraison restant à venir) ; après une clôture (annulée, expirée, clôture forcée),
 * aussi ceux qui participaient au moment de la clôture, en lecture seule.
 * Qui écrit : l'initiateur et les participants actifs, tant que la commande n'est ni terminée ni close.
 * Le CRC ne lit pas les conversations : il ne voit que les messages signalés (back-office, plus tard).
 * Un ancien participant (retiré ou annulé de lui-même) perd l'accès, y compris à l'historique.
 * Les messages d'un membre bloqué (dans un sens ou dans l'autre) ne sont jamais servis.
 */
import { and, eq, sql } from "drizzle-orm";
import { MESSAGE_NOTIFY_WINDOW_MINUTES, MESSAGE_PAGE_SIZE, type GroupOrderStatus } from "@equideos/shared";
import { conversation, conversationMessage, conversationRead, messageReport } from "../db/schema";
import type { Db, Tx } from "../db/client";
import { AppError, notFound } from "../lib/errors";
import { actorRole, type Actor } from "./actor";
import { audit } from "./audit";
import { canView, loadOrder, loadViewer, type OrderRow } from "./group-orders/core";
import { crcAccounts, notify } from "./notify";
import { recordDecision } from "./moderation";

/** Statuts où la conversation reste ouverte à l'écriture. */
const WRITABLE: GroupOrderStatus[] = ["seeking", "franco_reached", "ordering", "completed", "delivered"];

export interface Access {
  member: boolean;
  canWrite: boolean;
}

export const membersOnly = () =>
  new AppError(403, "CONVERSATION_MEMBERS_ONLY", "La conversation est réservée aux participants de cette commande.");

/** Droits du membre sur la conversation de cette commande. */
export async function conversationAccess(tx: Tx, order: OrderRow, accountId: string): Promise<Access> {
  if (order.status === "draft") return { member: false, canWrite: false };
  const isInitiator = order.initiatorId === accountId;
  const rows = await tx.execute<{ active: boolean; at_closure: boolean }>(sql`
    SELECT bool_or(pa.status IN ('interested','placed','paid','undeclared')) AS active,
           bool_or(i.closed_at IS NOT NULL AND pa.ended_at = i.closed_at) AS at_closure
    FROM participation pa JOIN interaction i ON i.id = pa.interaction_id
    WHERE pa.interaction_id = ${order.interactionId} AND pa.account_id = ${accountId}`);
  const active = rows[0]?.active === true;
  const atClosure = rows[0]?.at_closure === true;
  const member = isInitiator || active || atClosure;
  return { member, canWrite: (isInitiator || active) && WRITABLE.includes(order.status) };
}

/** Charge la commande et vérifie l'accès : 404 si la commande est invisible, 403 si la conversation est réservée. */
async function loadForConversation(tx: Tx, actor: Actor, orderId: string, now: Date) {
  const order = await loadOrder(tx, orderId);
  if (!order) throw notFound();
  const viewer = await loadViewer(tx, order, actor);
  const access = await conversationAccess(tx, order, actor.accountId);
  if (!access.member) {
    if (!canView(order, viewer, now)) throw notFound();
    throw membersOnly();
  }
  return { order, access };
}

export async function ensureConversation(tx: Tx, interactionId: string): Promise<string> {
  await tx.insert(conversation).values({ interactionId, kind: "group" }).onConflictDoNothing();
  const [c] = await tx
    .select({ id: conversation.id })
    .from(conversation)
    .where(and(eq(conversation.interactionId, interactionId), eq(conversation.kind, "group")));
  return c!.id;
}

async function findConversation(tx: Tx, interactionId: string): Promise<string | null> {
  const [c] = await tx
    .select({ id: conversation.id })
    .from(conversation)
    .where(and(eq(conversation.interactionId, interactionId), eq(conversation.kind, "group")));
  return c?.id ?? null;
}

/** Message du système (arrivée, départ, franco…), écrit dans la transaction de l'action qui le provoque. */
export async function postSystemMessage(tx: Tx, interactionId: string, body: string, now: Date = new Date()): Promise<void> {
  const conversationId = await ensureConversation(tx, interactionId);
  await tx.insert(conversationMessage).values({ conversationId, authorId: null, kind: "system", body, createdAt: now });
  await tx.update(conversation).set({ lastMessageAt: now }).where(eq(conversation.id, conversationId));
}

export const visibleAuthor = (accountId: string) => sql`(m.author_id IS NULL OR NOT EXISTS (
  SELECT 1 FROM block b WHERE (b.blocker_id = ${accountId} AND b.blocked_id = m.author_id)
                           OR (b.blocker_id = m.author_id AND b.blocked_id = ${accountId})))`;

export interface MessageView {
  seq: number;
  id: string;
  kind: "text" | "system";
  author: { pseudo: string; isMe: boolean; roles: ("initiator" | "receiver")[] } | null;
  /** Nul si le message a été masqué par le CRC. */
  body: string | null;
  hidden: boolean;
  createdAt: string;
}

export type MessageRow = {
  seq: string;
  id: string;
  kind: "text" | "system";
  author_id: string | null;
  body: string;
  hidden_at: Date | null;
  created_at: Date;
  pseudo: string | null;
};

/** Une page de messages d'une conversation (en ordre chronologique), sans les auteurs bloqués. */
export async function fetchMessages(
  db: Db | Tx,
  conversationId: string,
  viewerId: string,
  opts: { before?: number; after?: number },
): Promise<{ rows: MessageRow[]; hasMore: boolean }> {
  const forward = opts.after !== undefined;
  const limit = forward ? 200 : MESSAGE_PAGE_SIZE;
  const rows = await db.execute<MessageRow>(sql`
    SELECT m.seq, m.id, m.kind, m.author_id, m.body, m.hidden_at, m.created_at, pr.pseudo
    FROM conversation_message m LEFT JOIN profile pr ON pr.account_id = m.author_id
    WHERE m.conversation_id = ${conversationId} AND ${visibleAuthor(viewerId)}
      ${opts.before !== undefined ? sql`AND m.seq < ${opts.before}` : sql``}
      ${forward ? sql`AND m.seq > ${opts.after}` : sql``}
    ORDER BY m.seq ${forward ? sql`ASC` : sql`DESC`}
    LIMIT ${limit + 1}`);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  if (!forward) page.reverse();
  return { rows: page, hasMore };
}

export interface MessagePage {
  items: MessageView[];
  hasMore: boolean;
  canWrite: boolean;
  lastReadSeq: number;
}

export async function listMessages(
  db: Db,
  actor: Actor,
  orderId: string,
  opts: { before?: number; after?: number } = {},
  now: Date = new Date(),
): Promise<MessagePage> {
  const { order, access } = await loadForConversation(db, actor, orderId, now);
  const conversationId = await findConversation(db, orderId);
  const lastReadSeq = conversationId ? await readSeq(db, conversationId, actor.accountId) : 0;
  if (!conversationId) return { items: [], hasMore: false, canWrite: access.canWrite, lastReadSeq };

  const { rows: page, hasMore } = await fetchMessages(db, conversationId, actor.accountId, opts);
  return {
    items: page.map((r) => ({
      seq: Number(r.seq),
      id: r.id,
      kind: r.kind,
      author:
        r.author_id === null
          ? null
          : {
              pseudo: r.pseudo ?? "Membre",
              isMe: r.author_id === actor.accountId,
              roles: [
                ...(r.author_id === order.initiatorId ? (["initiator"] as const) : []),
                ...(r.author_id === order.receiverId ? (["receiver"] as const) : []),
              ],
            },
      body: r.hidden_at ? null : r.body,
      hidden: r.hidden_at !== null,
      createdAt: new Date(r.created_at).toISOString(),
    })),
    hasMore,
    canWrite: access.canWrite,
    lastReadSeq,
  };
}

export async function readSeq(tx: Tx, conversationId: string, accountId: string): Promise<number> {
  const [r] = await tx
    .select({ seq: conversationRead.lastReadSeq })
    .from(conversationRead)
    .where(and(eq(conversationRead.conversationId, conversationId), eq(conversationRead.accountId, accountId)));
  return r?.seq ?? 0;
}

export async function setReadSeq(tx: Tx, conversationId: string, accountId: string, seq: number, now: Date) {
  await tx
    .insert(conversationRead)
    .values({ conversationId, accountId, lastReadSeq: seq, updatedAt: now })
    .onConflictDoUpdate({
      target: [conversationRead.conversationId, conversationRead.accountId],
      set: { lastReadSeq: sql`GREATEST(${conversationRead.lastReadSeq}, ${seq})`, updatedAt: now },
    });
}

export interface PostCtx {
  db: Db;
  actor: Actor;
  now?: Date;
  requestId?: string;
}

/** Écrit un message ; prévient les autres membres (au plus une notification par fenêtre de 15 minutes). */
export async function postMessage(c: PostCtx, orderId: string, body: string): Promise<MessageView> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const { order, access } = await loadForConversation(tx, c.actor, orderId, now);
    if (!access.canWrite)
      throw new AppError(409, "CONVERSATION_CLOSED", "La conversation est fermée : cette commande est terminée ou close.");
    const conversationId = await ensureConversation(tx, orderId);
    const [m] = await tx
      .insert(conversationMessage)
      .values({ conversationId, authorId: c.actor.accountId, kind: "text", body, createdAt: now })
      .returning({ id: conversationMessage.id, seq: conversationMessage.seq });
    await tx.update(conversation).set({ lastMessageAt: now }).where(eq(conversation.id, conversationId));
    await setReadSeq(tx, conversationId, c.actor.accountId, m!.seq, now);

    const recipients = await tx.execute<{ id: string }>(sql`
      SELECT DISTINCT a.id FROM (
        SELECT ${order.initiatorId}::uuid AS id
        UNION SELECT pa.account_id FROM participation pa
          WHERE pa.interaction_id = ${orderId} AND pa.status IN ('interested','placed','paid','undeclared')
      ) a
      WHERE a.id <> ${c.actor.accountId}
        AND NOT EXISTS (SELECT 1 FROM block b WHERE (b.blocker_id = a.id AND b.blocked_id = ${c.actor.accountId})
                                               OR (b.blocker_id = ${c.actor.accountId} AND b.blocked_id = a.id))`);
    const windowStart = Math.floor(now.getTime() / (MESSAGE_NOTIFY_WINDOW_MINUTES * 60_000));
    // Le texte du message n'est jamais copié dans la notification (écran verrouillé, courriel).
    await notify(
      tx,
      recipients.map((r) => r.id),
      "new_message",
      { interactionId: orderId, payload: { ecCode: order.ecCode }, dedupe: (accountId) => `msg:${conversationId}:${accountId}:${windowStart}` },
    );
    const [pr] = await tx.execute<{ pseudo: string }>(sql`SELECT pseudo FROM profile WHERE account_id = ${c.actor.accountId}`);
    return {
      seq: m!.seq,
      id: m!.id,
      kind: "text" as const,
      author: {
        pseudo: pr?.pseudo ?? "",
        isMe: true,
        roles: [
          ...(c.actor.accountId === order.initiatorId ? (["initiator"] as const) : []),
          ...(c.actor.accountId === order.receiverId ? (["receiver"] as const) : []),
        ],
      },
      body,
      hidden: false,
      createdAt: now.toISOString(),
    };
  });
}

export async function markRead(db: Db, actor: Actor, orderId: string, upToSeq: number, now: Date = new Date()): Promise<void> {
  await loadForConversation(db, actor, orderId, now);
  const conversationId = await findConversation(db, orderId);
  if (!conversationId) return;
  const [{ max }] = (await db.execute<{ max: string | null }>(
    sql`SELECT max(seq) AS max FROM conversation_message WHERE conversation_id = ${conversationId}`,
  )) as unknown as [{ max: string | null }];
  await setReadSeq(db, conversationId, actor.accountId, Math.min(upToSeq, Number(max ?? 0)), now);
}

/** Signalement d'un message au CRC ; le message reste visible jusqu'à sa décision. */
export async function reportMessage(c: PostCtx, messageId: string, reason: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const [m] = await tx.execute<{ id: string; author_id: string | null; interaction_id: string; kind: string; participation_id: string | null }>(sql`
      SELECT m.id, m.author_id, cv.interaction_id, cv.kind, cv.participation_id FROM conversation_message m
      JOIN conversation cv ON cv.id = m.conversation_id WHERE m.id = ${messageId}`);
    if (!m) throw new AppError(404, "NOT_FOUND", "Ce message n'existe pas.");
    let payload: Record<string, unknown> = {};
    if (m.kind === "private") {
      // Conversation à deux (relais, dépannage) : seuls l'initiateur et le candidat peuvent signaler.
      const [p] = await tx.execute<{ ok: boolean; service: string }>(sql`
        SELECT (pa.account_id = ${c.actor.accountId} OR i.initiator_id = ${c.actor.accountId}) AS ok, i.service
        FROM participation pa JOIN interaction i ON i.id = pa.interaction_id WHERE pa.id = ${m.participation_id}`);
      if (!p?.ok) throw new AppError(404, "NOT_FOUND", "Ce message n'existe pas.");
      payload = { service: p.service };
    } else {
      const order = await loadOrder(tx, m.interaction_id);
      if (!order || !(await conversationAccess(tx, order, c.actor.accountId)).member)
        throw new AppError(404, "NOT_FOUND", "Ce message n'existe pas.");
      payload = { ecCode: order.ecCode };
    }
    if (m.author_id === null || m.author_id === c.actor.accountId)
      throw new AppError(422, "REPORT_NOT_ALLOWED", "Ce message ne peut pas être signalé.");
    const inserted = await tx
      .insert(messageReport)
      .values({ messageId, reporterId: c.actor.accountId, reason, createdAt: now })
      .onConflictDoNothing()
      .returning({ id: messageReport.id });
    if (inserted.length === 0) return; // déjà signalé par ce membre
    await audit(tx, {
      actorId: c.actor.accountId,
      actorRole: actorRole(c.actor),
      entityType: "conversation_message",
      entityId: messageId,
      action: "report",
      reason,
      requestId: c.requestId ?? null,
    });
    await notify(tx, await crcAccounts(tx), "crc_message_reported", { interactionId: m.interaction_id, payload });
  });
}

/** Masquage par le CRC (utilisé par le back-office, et dès maintenant par la ligne de commande). */
export async function hideMessage(tx: Tx, crcId: string | null, messageId: string, reason: string, now: Date = new Date()): Promise<void> {
  const [m] = await tx.execute<{ author_id: string | null; interaction_id: string; hidden_at: Date | null }>(sql`
    SELECT m.author_id, cv.interaction_id, m.hidden_at FROM conversation_message m JOIN conversation cv ON cv.id = m.conversation_id WHERE m.id = ${messageId}`);
  if (m?.author_id && !m.hidden_at) {
    await recordDecision(tx, { kind: "message_hidden", subjectId: m.author_id, entityType: "conversation_message", entityId: messageId, interactionId: m.interaction_id, reason, decidedBy: crcId, now });
    await notify(tx, [m.author_id], "message_hidden", { interactionId: m.interaction_id, payload: { reason } });
  }
  await tx
    .update(conversationMessage)
    .set({ hiddenAt: now, hiddenBy: crcId, hiddenReason: reason })
    .where(eq(conversationMessage.id, messageId));
  await tx
    .update(messageReport)
    .set({ handledAt: now, handledBy: crcId, decision: "hidden" })
    .where(and(eq(messageReport.messageId, messageId), sql`${messageReport.handledAt} IS NULL`));
  await audit(tx, { actorId: crcId, actorRole: crcId ? "crc" : "system", entityType: "conversation_message", entityId: messageId, action: "hide", reason });
}

export interface ConversationSummary {
  orderId: string;
  ecCode: string;
  commune: string;
  status: GroupOrderStatus;
  canWrite: boolean;
  unread: number;
  lastMessage: { preview: string | null; system: boolean; at: string } | null;
}

/** Onglet Messages : les conversations du membre, les plus récentes d'abord. */
export async function listConversations(db: Db, actor: Actor): Promise<ConversationSummary[]> {
  const me = actor.accountId;
  const rows = await db.execute<{
    order_id: string;
    ec_code: string;
    commune: string;
    department: string;
    status: GroupOrderStatus;
    initiator_id: string;
    active: boolean;
    unread: number;
    last_body: string | null;
    last_kind: string | null;
    last_hidden: boolean | null;
    last_at: Date | null;
  }>(sql`
    WITH mine AS (
      SELECT i.id, bool_or(pa.status IN ('interested','placed','paid','undeclared')) AS active
      FROM interaction i
      LEFT JOIN participation pa ON pa.interaction_id = i.id AND pa.account_id = ${me}
      WHERE i.service = 'group_order'
        AND (i.initiator_id = ${me} OR pa.status IN ('interested','placed','paid','undeclared')
             OR (i.closed_at IS NOT NULL AND pa.ended_at = i.closed_at))
      GROUP BY i.id
    )
    SELECT go.interaction_id AS order_id, go.ec_code, c.name AS commune, c.department, go.status, i.initiator_id,
           coalesce(mine.active, false) AS active,
           (SELECT count(*)::int FROM conversation_message m
              WHERE m.conversation_id = cv.id AND m.seq > coalesce(r.last_read_seq, 0)
                AND m.kind = 'text' AND m.author_id IS DISTINCT FROM ${me} AND m.hidden_at IS NULL AND ${visibleAuthor(me)}) AS unread,
           lm.body AS last_body, lm.kind AS last_kind, lm.hidden_at IS NOT NULL AS last_hidden, lm.created_at AS last_at
    FROM mine
    JOIN group_order go ON go.interaction_id = mine.id
    JOIN interaction i ON i.id = go.interaction_id
    JOIN commune c ON c.insee = i.commune_insee
    LEFT JOIN conversation cv ON cv.interaction_id = i.id AND cv.kind = 'group'
    LEFT JOIN conversation_read r ON r.conversation_id = cv.id AND r.account_id = ${me}
    LEFT JOIN LATERAL (
      SELECT m.body, m.kind, m.hidden_at, m.created_at FROM conversation_message m
      WHERE m.conversation_id = cv.id AND ${visibleAuthor(me)} ORDER BY m.seq DESC LIMIT 1
    ) lm ON true
    WHERE go.status <> 'draft'
    ORDER BY coalesce(lm.created_at, i.published_at, i.created_at) DESC
    LIMIT 100`);
  return rows.map((r) => ({
    orderId: r.order_id,
    ecCode: r.ec_code,
    commune: `${r.commune} (${r.department})`,
    status: r.status,
    canWrite: (r.initiator_id === me || r.active) && WRITABLE.includes(r.status),
    unread: Number(r.unread),
    lastMessage: r.last_at
      ? {
          preview: r.last_hidden ? null : truncate(r.last_body ?? "", 90),
          system: r.last_kind === "system",
          at: new Date(r.last_at).toISOString(),
        }
      : null,
  }));
}

/** Pour la fiche : nombre de messages non lus (ceux des membres ; les messages du système ont déjà leur notification) et droit d'écrire. */
export async function conversationBadge(tx: Tx, order: OrderRow, accountId: string): Promise<{ unread: number; canWrite: boolean } | null> {
  const access = await conversationAccess(tx, order, accountId);
  if (!access.member) return null;
  const [r] = await tx.execute<{ unread: number }>(sql`
    SELECT count(*)::int AS unread FROM conversation_message m
    JOIN conversation cv ON cv.id = m.conversation_id AND cv.interaction_id = ${order.interactionId} AND cv.kind = 'group'
    LEFT JOIN conversation_read r ON r.conversation_id = cv.id AND r.account_id = ${accountId}
    WHERE m.seq > coalesce(r.last_read_seq, 0) AND m.kind = 'text' AND m.author_id IS DISTINCT FROM ${accountId}
      AND m.hidden_at IS NULL AND ${visibleAuthor(accountId)}`);
  return { unread: Number(r?.unread ?? 0), canWrite: access.canWrite };
}

export function truncate(s: string, n: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length <= n ? one : one.slice(0, n - 1).trimEnd() + "…";
}
