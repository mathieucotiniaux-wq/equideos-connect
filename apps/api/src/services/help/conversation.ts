/**
 * Conversation privée de Se dépanner : une par réponse, entre l'initiateur et le membre qui répond, personne d'autre.
 * C'est là que se conviennent le lieu de remise et l'éventuelle contrepartie (l'application ne les gère pas).
 *
 * Écriture : tant que l'annonce est ouverte et la réponse active ; après la fermeture, les conversations des réponses
 * retenues restent ouvertes 30 jours, puis passent en lecture seule. Le CRC ne voit que les messages signalés.
 */
import { eq, sql } from "drizzle-orm";
import { HELP_ACTIVE_RESPONSES, HELP_PRIVATE_READONLY_DAYS, MESSAGE_NOTIFY_WINDOW_MINUTES, type HelpKind, type HelpStatus, type HelpResponseStatus } from "@equideos/shared";
import { conversation, conversationMessage } from "../../db/schema";
import type { Db, Tx } from "../../db/client";
import { AppError } from "../../lib/errors";
import { fetchMessages, readSeq, setReadSeq, truncate, visibleAuthor, type MessagePage, type MessageView } from "../conversations";
import { notify } from "../notify";
import { isBlockedBetween } from "../group-orders/core";
import { ensurePrivateConversation } from "../relays/conversation";
import { helpNotFound, helpResponseById, loadHelp, type Ctx, type HelpRow } from "./core";
import type { Actor } from "../actor";

export { ensurePrivateConversation };

export function helpCanWrite(status: HelpStatus, closedAt: Date | null, response: { status: HelpResponseStatus }, now: Date): boolean {
  if (status !== "closed") return HELP_ACTIVE_RESPONSES.includes(response.status);
  if (response.status !== "retained" || !closedAt) return false;
  return now.getTime() < closedAt.getTime() + HELP_PRIVATE_READONLY_DAYS * 86_400_000;
}

export async function postHelpSystemMessage(tx: Tx, helpId: string, participationId: string, body: string, now: Date) {
  const conversationId = await ensurePrivateConversation(tx, helpId, participationId);
  await tx.insert(conversationMessage).values({ conversationId, authorId: null, kind: "system", body, createdAt: now });
  await tx.update(conversation).set({ lastMessageAt: now }).where(eq(conversation.id, conversationId));
}

async function loadPrivate(tx: Tx, actor: Actor, helpId: string, responseId: string, now: Date) {
  const help = await loadHelp(tx, helpId);
  if (!help) throw helpNotFound();
  const response = await helpResponseById(tx, helpId, responseId);
  if (!response) throw helpNotFound();
  const me = actor.accountId;
  if (me !== help.initiatorId && me !== response.accountId) throw helpNotFound();
  if (await isBlockedBetween(tx, help.initiatorId, response.accountId)) throw helpNotFound();
  const other = me === help.initiatorId ? response.accountId : help.initiatorId;
  return { help, response, other, canWrite: helpCanWrite(help.status, help.closedAt, response, now) };
}

function toView(r: Awaited<ReturnType<typeof fetchMessages>>["rows"][number], me: string, help: HelpRow): MessageView {
  return {
    seq: Number(r.seq),
    id: r.id,
    kind: r.kind,
    author:
      r.author_id === null ? null : { pseudo: r.pseudo ?? "Membre", isMe: r.author_id === me, roles: r.author_id === help.initiatorId ? ["initiator"] : [] },
    body: r.hidden_at ? null : r.body,
    hidden: r.hidden_at !== null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

export async function listHelpMessages(
  db: Db,
  actor: Actor,
  helpId: string,
  responseId: string,
  opts: { before?: number; after?: number } = {},
  now: Date = new Date(),
): Promise<MessagePage & { otherPseudo: string }> {
  const { help, other, canWrite } = await loadPrivate(db, actor, helpId, responseId, now);
  const conversationId = await ensurePrivateConversation(db, helpId, responseId);
  const lastReadSeq = await readSeq(db, conversationId, actor.accountId);
  const { rows, hasMore } = await fetchMessages(db, conversationId, actor.accountId, opts);
  const [p] = await db.execute<{ pseudo: string }>(sql`SELECT pseudo FROM profile WHERE account_id = ${other}`);
  return { items: rows.map((r) => toView(r, actor.accountId, help)), hasMore, canWrite, lastReadSeq, otherPseudo: p?.pseudo ?? "Membre" };
}

export async function postHelpMessage(c: Ctx, helpId: string, responseId: string, body: string): Promise<MessageView> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const { help, other, canWrite } = await loadPrivate(tx, c.actor, helpId, responseId, now);
    if (!canWrite) throw new AppError(409, "CONVERSATION_CLOSED", "La conversation est en lecture seule.");
    const conversationId = await ensurePrivateConversation(tx, helpId, responseId);
    const [m] = await tx
      .insert(conversationMessage)
      .values({ conversationId, authorId: c.actor.accountId, kind: "text", body, createdAt: now })
      .returning({ id: conversationMessage.id, seq: conversationMessage.seq });
    await tx.update(conversation).set({ lastMessageAt: now }).where(eq(conversation.id, conversationId));
    await setReadSeq(tx, conversationId, c.actor.accountId, m!.seq, now);
    const windowStart = Math.floor(now.getTime() / (MESSAGE_NOTIFY_WINDOW_MINUTES * 60_000));
    await notify(tx, [other], "help_message", {
      interactionId: helpId,
      payload: { responseId },
      dedupe: (id) => `msg:${conversationId}:${id}:${windowStart}`,
    });
    const [pr] = await tx.execute<{ pseudo: string }>(sql`SELECT pseudo FROM profile WHERE account_id = ${c.actor.accountId}`);
    return {
      seq: m!.seq,
      id: m!.id,
      kind: "text" as const,
      author: { pseudo: pr?.pseudo ?? "", isMe: true, roles: c.actor.accountId === help.initiatorId ? (["initiator"] as const).slice() : [] },
      body,
      hidden: false,
      createdAt: now.toISOString(),
    };
  });
}

export async function markHelpRead(db: Db, actor: Actor, helpId: string, responseId: string, upToSeq: number, now: Date = new Date()) {
  await loadPrivate(db, actor, helpId, responseId, now);
  const conversationId = await ensurePrivateConversation(db, helpId, responseId);
  const [r] = await db.execute<{ max: string | null }>(sql`SELECT max(seq) AS max FROM conversation_message WHERE conversation_id = ${conversationId}`);
  await setReadSeq(db, conversationId, actor.accountId, Math.min(upToSeq, Number(r?.max ?? 0)), now);
}

/** Non lus par réponse, pour la fiche. */
export async function helpUnreadByResponse(tx: Tx | Db, helpId: string, accountId: string): Promise<Map<string, number>> {
  const rows = await tx.execute<{ participation_id: string; unread: number }>(sql`
    SELECT cv.participation_id,
           (SELECT count(*)::int FROM conversation_message m
             WHERE m.conversation_id = cv.id AND m.seq > coalesce(r.last_read_seq, 0) AND m.kind = 'text'
               AND m.author_id IS DISTINCT FROM ${accountId} AND m.hidden_at IS NULL AND ${visibleAuthor(accountId)}) AS unread
    FROM conversation cv
    LEFT JOIN conversation_read r ON r.conversation_id = cv.id AND r.account_id = ${accountId}
    WHERE cv.interaction_id = ${helpId} AND cv.kind = 'private'`);
  return new Map(rows.map((r) => [r.participation_id, Number(r.unread)]));
}

export interface HelpConversationSummary {
  helpId: string;
  responseId: string;
  otherPseudo: string;
  commune: string;
  kind: HelpKind;
  product: string;
  status: HelpStatus;
  isInitiator: boolean;
  canWrite: boolean;
  unread: number;
  lastMessage: { preview: string | null; system: boolean; at: string } | null;
}

/** Onglet Messages : conversations privées de dépannage du membre. */
export async function listHelpConversations(db: Db, actor: Actor, now: Date = new Date()): Promise<HelpConversationSummary[]> {
  const me = actor.accountId;
  const rows = await db.execute<{
    help_id: string;
    response_id: string;
    initiator_id: string;
    other_pseudo: string;
    commune: string;
    department: string;
    kind: HelpKind;
    product: string;
    status: HelpStatus;
    closed_at: Date | null;
    response_status: HelpResponseStatus;
    unread: number;
    last_body: string | null;
    last_kind: string | null;
    last_hidden: boolean | null;
    last_at: Date | null;
  }>(sql`
    SELECT i.id AS help_id, pa.id AS response_id, i.initiator_id, op.pseudo AS other_pseudo, c.name AS commune, c.department,
           h.kind, h.product, h.status, i.closed_at, hr.status AS response_status,
           (SELECT count(*)::int FROM conversation_message m
              WHERE m.conversation_id = cv.id AND m.seq > coalesce(rd.last_read_seq, 0) AND m.kind = 'text'
                AND m.author_id IS DISTINCT FROM ${me} AND m.hidden_at IS NULL AND ${visibleAuthor(me)}) AS unread,
           lm.body AS last_body, lm.kind AS last_kind, lm.hidden_at IS NOT NULL AS last_hidden, lm.created_at AS last_at
    FROM conversation cv
    JOIN participation pa ON pa.id = cv.participation_id
    JOIN help_response hr ON hr.participation_id = pa.id
    JOIN interaction i ON i.id = pa.interaction_id
    JOIN help_post h ON h.interaction_id = i.id
    JOIN commune c ON c.insee = i.commune_insee
    JOIN profile op ON op.account_id = CASE WHEN i.initiator_id = ${me} THEN pa.account_id ELSE i.initiator_id END
    LEFT JOIN conversation_read rd ON rd.conversation_id = cv.id AND rd.account_id = ${me}
    LEFT JOIN LATERAL (
      SELECT m.body, m.kind, m.hidden_at, m.created_at FROM conversation_message m
      WHERE m.conversation_id = cv.id AND ${visibleAuthor(me)} ORDER BY m.seq DESC LIMIT 1
    ) lm ON true
    WHERE cv.kind = 'private' AND (i.initiator_id = ${me} OR pa.account_id = ${me})
      AND NOT EXISTS (SELECT 1 FROM block b WHERE (b.blocker_id = i.initiator_id AND b.blocked_id = pa.account_id)
                                             OR (b.blocker_id = pa.account_id AND b.blocked_id = i.initiator_id))
      AND lm.created_at IS NOT NULL
    ORDER BY lm.created_at DESC
    LIMIT 100`);
  return rows.map((r) => ({
    helpId: r.help_id,
    responseId: r.response_id,
    otherPseudo: r.other_pseudo,
    commune: `${r.commune} (${r.department})`,
    kind: r.kind,
    product: r.product,
    status: r.status,
    isInitiator: r.initiator_id === me,
    canWrite: helpCanWrite(r.status, r.closed_at ? new Date(r.closed_at) : null, { status: r.response_status }, now),
    unread: Number(r.unread),
    lastMessage: r.last_at
      ? { preview: r.last_hidden ? null : truncate(r.last_body ?? "", 90), system: r.last_kind === "system", at: new Date(r.last_at).toISOString() }
      : null,
  }));
}
