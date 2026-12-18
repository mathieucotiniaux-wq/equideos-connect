/**
 * Conversation privée d'Adopt my foal : une par réponse, entre l'initiateur et le membre qui répond, personne d'autre.
 * C'est là que se règlent la suite et le prêt (l'application s'arrête à la mise en relation).
 *
 * Écriture : tant que l'annonce est publiée et la réponse active ; une fois la mise en relation faite, la conversation
 * des deux propriétaires reste ouverte. Le CRC ne voit que les messages signalés.
 */
import { eq, sql } from "drizzle-orm";
import { FOAL_ACTIVE_RESPONSES, MESSAGE_NOTIFY_WINDOW_MINUTES, type FoalKind, type FoalResponseStatus, type FoalStatus } from "@equideos/shared";
import { conversation, conversationMessage } from "../../db/schema";
import type { Db, Tx } from "../../db/client";
import { AppError } from "../../lib/errors";
import { fetchMessages, readSeq, setReadSeq, truncate, visibleAuthor, type MessagePage, type MessageView } from "../conversations";
import { notify } from "../notify";
import { isBlockedBetween } from "../group-orders/core";
import { ensurePrivateConversation } from "../relays/conversation";
import { foalNotFound, foalResponseById, loadFoal, type Ctx, type FoalRow } from "./core";
import type { Actor } from "../actor";

export { ensurePrivateConversation };

export function foalCanWrite(status: FoalStatus, response: { status: FoalResponseStatus }): boolean {
  if (response.status === "matched") return true;
  return status === "open" && FOAL_ACTIVE_RESPONSES.includes(response.status);
}

export async function postFoalSystemMessage(tx: Tx, foalId: string, participationId: string, body: string, now: Date) {
  const conversationId = await ensurePrivateConversation(tx, foalId, participationId);
  await tx.insert(conversationMessage).values({ conversationId, authorId: null, kind: "system", body, createdAt: now });
  await tx.update(conversation).set({ lastMessageAt: now }).where(eq(conversation.id, conversationId));
}

async function loadPrivate(tx: Tx, actor: Actor, foalId: string, responseId: string) {
  const foal = await loadFoal(tx, foalId);
  if (!foal) throw foalNotFound();
  const response = await foalResponseById(tx, foalId, responseId);
  if (!response) throw foalNotFound();
  const me = actor.accountId;
  if (me !== foal.initiatorId && me !== response.accountId) throw foalNotFound();
  if (await isBlockedBetween(tx, foal.initiatorId, response.accountId)) throw foalNotFound();
  const other = me === foal.initiatorId ? response.accountId : foal.initiatorId;
  return { foal, response, other, canWrite: foalCanWrite(foal.status, response) };
}

function toView(r: Awaited<ReturnType<typeof fetchMessages>>["rows"][number], me: string, foal: FoalRow): MessageView {
  return {
    seq: Number(r.seq),
    id: r.id,
    kind: r.kind,
    author:
      r.author_id === null ? null : { pseudo: r.pseudo ?? "Membre", isMe: r.author_id === me, roles: r.author_id === foal.initiatorId ? ["initiator"] : [] },
    body: r.hidden_at ? null : r.body,
    hidden: r.hidden_at !== null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

export async function listFoalMessages(
  db: Db,
  actor: Actor,
  foalId: string,
  responseId: string,
  opts: { before?: number; after?: number } = {},
): Promise<MessagePage & { otherPseudo: string }> {
  const { foal, other, canWrite } = await loadPrivate(db, actor, foalId, responseId);
  const conversationId = await ensurePrivateConversation(db, foalId, responseId);
  const lastReadSeq = await readSeq(db, conversationId, actor.accountId);
  const { rows, hasMore } = await fetchMessages(db, conversationId, actor.accountId, opts);
  const [p] = await db.execute<{ pseudo: string }>(sql`SELECT pseudo FROM profile WHERE account_id = ${other}`);
  return { items: rows.map((r) => toView(r, actor.accountId, foal)), hasMore, canWrite, lastReadSeq, otherPseudo: p?.pseudo ?? "Membre" };
}

export async function postFoalMessage(c: Ctx, foalId: string, responseId: string, body: string): Promise<MessageView> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const { foal, other, canWrite } = await loadPrivate(tx, c.actor, foalId, responseId);
    if (!canWrite) throw new AppError(409, "CONVERSATION_CLOSED", "La conversation est en lecture seule.");
    const conversationId = await ensurePrivateConversation(tx, foalId, responseId);
    const [m] = await tx
      .insert(conversationMessage)
      .values({ conversationId, authorId: c.actor.accountId, kind: "text", body, createdAt: now })
      .returning({ id: conversationMessage.id, seq: conversationMessage.seq });
    await tx.update(conversation).set({ lastMessageAt: now }).where(eq(conversation.id, conversationId));
    await setReadSeq(tx, conversationId, c.actor.accountId, m!.seq, now);
    const windowStart = Math.floor(now.getTime() / (MESSAGE_NOTIFY_WINDOW_MINUTES * 60_000));
    await notify(tx, [other], "foal_message", {
      interactionId: foalId,
      payload: { responseId },
      dedupe: (id) => `msg:${conversationId}:${id}:${windowStart}`,
    });
    const [pr] = await tx.execute<{ pseudo: string }>(sql`SELECT pseudo FROM profile WHERE account_id = ${c.actor.accountId}`);
    return {
      seq: m!.seq,
      id: m!.id,
      kind: "text" as const,
      author: { pseudo: pr?.pseudo ?? "", isMe: true, roles: c.actor.accountId === foal.initiatorId ? (["initiator"] as const).slice() : [] },
      body,
      hidden: false,
      createdAt: now.toISOString(),
    };
  });
}

export async function markFoalRead(db: Db, actor: Actor, foalId: string, responseId: string, upToSeq: number, now: Date = new Date()) {
  await loadPrivate(db, actor, foalId, responseId);
  const conversationId = await ensurePrivateConversation(db, foalId, responseId);
  const [r] = await db.execute<{ max: string | null }>(sql`SELECT max(seq) AS max FROM conversation_message WHERE conversation_id = ${conversationId}`);
  await setReadSeq(db, conversationId, actor.accountId, Math.min(upToSeq, Number(r?.max ?? 0)), now);
}

/** Non lus par réponse, pour la fiche. */
export async function foalUnreadByResponse(tx: Tx | Db, foalId: string, accountId: string): Promise<Map<string, number>> {
  const rows = await tx.execute<{ participation_id: string; unread: number }>(sql`
    SELECT cv.participation_id,
           (SELECT count(*)::int FROM conversation_message m
             WHERE m.conversation_id = cv.id AND m.seq > coalesce(r.last_read_seq, 0) AND m.kind = 'text'
               AND m.author_id IS DISTINCT FROM ${accountId} AND m.hidden_at IS NULL AND ${visibleAuthor(accountId)}) AS unread
    FROM conversation cv
    LEFT JOIN conversation_read r ON r.conversation_id = cv.id AND r.account_id = ${accountId}
    WHERE cv.interaction_id = ${foalId} AND cv.kind = 'private'`);
  return new Map(rows.map((r) => [r.participation_id, Number(r.unread)]));
}

export interface FoalConversationSummary {
  foalId: string;
  responseId: string;
  otherPseudo: string;
  commune: string;
  kind: FoalKind;
  status: FoalStatus;
  isInitiator: boolean;
  canWrite: boolean;
  unread: number;
  lastMessage: { preview: string | null; system: boolean; at: string } | null;
}

/** Onglet Messages : conversations privées Adopt my foal du membre. */
export async function listFoalConversations(db: Db, actor: Actor): Promise<FoalConversationSummary[]> {
  const me = actor.accountId;
  const rows = await db.execute<{
    foal_id: string;
    response_id: string;
    initiator_id: string;
    other_pseudo: string;
    commune: string;
    department: string;
    kind: FoalKind;
    status: FoalStatus;
    response_status: FoalResponseStatus;
    unread: number;
    last_body: string | null;
    last_kind: string | null;
    last_hidden: boolean | null;
    last_at: Date | null;
  }>(sql`
    SELECT i.id AS foal_id, pa.id AS response_id, i.initiator_id, op.pseudo AS other_pseudo, c.name AS commune, c.department,
           f.kind, f.status, fr.status AS response_status,
           (SELECT count(*)::int FROM conversation_message m
              WHERE m.conversation_id = cv.id AND m.seq > coalesce(rd.last_read_seq, 0) AND m.kind = 'text'
                AND m.author_id IS DISTINCT FROM ${me} AND m.hidden_at IS NULL AND ${visibleAuthor(me)}) AS unread,
           lm.body AS last_body, lm.kind AS last_kind, lm.hidden_at IS NOT NULL AS last_hidden, lm.created_at AS last_at
    FROM conversation cv
    JOIN participation pa ON pa.id = cv.participation_id
    JOIN foal_response fr ON fr.participation_id = pa.id
    JOIN interaction i ON i.id = pa.interaction_id
    JOIN foal_post f ON f.interaction_id = i.id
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
    foalId: r.foal_id,
    responseId: r.response_id,
    otherPseudo: r.other_pseudo,
    commune: `${r.commune} (${r.department})`,
    kind: r.kind,
    status: r.status,
    isInitiator: r.initiator_id === me,
    canWrite: foalCanWrite(r.status, { status: r.response_status }),
    unread: Number(r.unread),
    lastMessage: r.last_at
      ? { preview: r.last_hidden ? null : truncate(r.last_body ?? "", 90), system: r.last_kind === "system", at: new Date(r.last_at).toISOString() }
      : null,
  }));
}
