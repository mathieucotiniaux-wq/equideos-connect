/**
 * Conversation privée de Trouver un relais : une par réponse, entre l'initiateur et le candidat, personne d'autre.
 * L'adresse et les codes d'accès se donnent ici, une fois le relais confirmé (jamais dans un champ de la demande).
 *
 * Lecture : les deux personnes, toujours (sauf blocage). Écriture : tant que la demande n'est pas close et que la réponse
 * est active ; après la clôture, la conversation du relais confirmé reste ouverte 30 jours, puis passe en lecture seule.
 * Le CRC ne lit pas les conversations ; il ne voit que les messages signalés.
 */
import { and, eq, sql } from "drizzle-orm";
import { MESSAGE_NOTIFY_WINDOW_MINUTES, RELAY_ACTIVE_RESPONSES, RELAY_PRIVATE_READONLY_DAYS, isRelayFinal, type RelayStatus } from "@equideos/shared";
import { conversation, conversationMessage } from "../../db/schema";
import type { Db, Tx } from "../../db/client";
import { AppError } from "../../lib/errors";
import { fetchMessages, readSeq, setReadSeq, truncate, visibleAuthor, type MessagePage, type MessageView } from "../conversations";
import { notify } from "../notify";
import { isBlockedBetween } from "../group-orders/core";
import { loadRelay, responseById, type Ctx, type RelayRow, type ResponseRow } from "./core";
import type { Actor } from "../actor";

const relayNotFound = () => new AppError(404, "NOT_FOUND", "Cette demande de relais n'existe pas ou n'est plus visible.");

export async function ensurePrivateConversation(tx: Tx, relayId: string, participationId: string): Promise<string> {
  await tx.insert(conversation).values({ interactionId: relayId, kind: "private", participationId }).onConflictDoNothing();
  const [c] = await tx
    .select({ id: conversation.id })
    .from(conversation)
    .where(and(eq(conversation.participationId, participationId), eq(conversation.kind, "private")));
  return c!.id;
}

export async function postPrivateSystemMessage(tx: Tx, relayId: string, participationId: string, body: string, now: Date) {
  const conversationId = await ensurePrivateConversation(tx, relayId, participationId);
  await tx.insert(conversationMessage).values({ conversationId, authorId: null, kind: "system", body, createdAt: now });
  await tx.update(conversation).set({ lastMessageAt: now }).where(eq(conversation.id, conversationId));
}

export function privateCanWrite(status: RelayStatus, closedAt: Date | null, response: ResponseRow, now: Date): boolean {
  if (!isRelayFinal(status)) return RELAY_ACTIVE_RESPONSES.includes(response.status);
  if (response.status !== "confirmed" || !closedAt) return false;
  return now.getTime() < closedAt.getTime() + RELAY_PRIVATE_READONLY_DAYS * 86_400_000;
}

async function loadPrivate(tx: Tx, actor: Actor, relayId: string, responseId: string, now: Date) {
  const relay = await loadRelay(tx, relayId);
  if (!relay) throw relayNotFound();
  const response = await responseById(tx, relayId, responseId);
  if (!response) throw relayNotFound();
  const me = actor.accountId;
  if (me !== relay.initiatorId && me !== response.accountId) throw relayNotFound();
  if (await isBlockedBetween(tx, relay.initiatorId, response.accountId)) throw relayNotFound();
  const other = me === relay.initiatorId ? response.accountId : relay.initiatorId;
  return { relay, response, other, canWrite: privateCanWrite(relay.status, relay.closedAt, response, now) };
}

function toView(r: Awaited<ReturnType<typeof fetchMessages>>["rows"][number], me: string, relay: RelayRow): MessageView {
  return {
    seq: Number(r.seq),
    id: r.id,
    kind: r.kind,
    author:
      r.author_id === null
        ? null
        : { pseudo: r.pseudo ?? "Membre", isMe: r.author_id === me, roles: r.author_id === relay.initiatorId ? ["initiator"] : [] },
    body: r.hidden_at ? null : r.body,
    hidden: r.hidden_at !== null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

export async function listPrivateMessages(
  db: Db,
  actor: Actor,
  relayId: string,
  responseId: string,
  opts: { before?: number; after?: number } = {},
  now: Date = new Date(),
): Promise<MessagePage & { otherPseudo: string }> {
  const { relay, other, canWrite } = await loadPrivate(db, actor, relayId, responseId, now);
  const conversationId = await ensurePrivateConversation(db, relayId, responseId);
  const lastReadSeq = await readSeq(db, conversationId, actor.accountId);
  const { rows, hasMore } = await fetchMessages(db, conversationId, actor.accountId, opts);
  const [p] = await db.execute<{ pseudo: string }>(sql`SELECT pseudo FROM profile WHERE account_id = ${other}`);
  return { items: rows.map((r) => toView(r, actor.accountId, relay)), hasMore, canWrite, lastReadSeq, otherPseudo: p?.pseudo ?? "Membre" };
}

export async function postPrivateMessage(c: Ctx, relayId: string, responseId: string, body: string): Promise<MessageView> {
  const now = c.now ?? new Date();
  return c.db.transaction(async (tx) => {
    const { relay, other, canWrite } = await loadPrivate(tx, c.actor, relayId, responseId, now);
    if (!canWrite) throw new AppError(409, "CONVERSATION_CLOSED", "La conversation est en lecture seule.");
    const conversationId = await ensurePrivateConversation(tx, relayId, responseId);
    const [m] = await tx
      .insert(conversationMessage)
      .values({ conversationId, authorId: c.actor.accountId, kind: "text", body, createdAt: now })
      .returning({ id: conversationMessage.id, seq: conversationMessage.seq });
    await tx.update(conversation).set({ lastMessageAt: now }).where(eq(conversation.id, conversationId));
    await setReadSeq(tx, conversationId, c.actor.accountId, m!.seq, now);
    const windowStart = Math.floor(now.getTime() / (MESSAGE_NOTIFY_WINDOW_MINUTES * 60_000));
    await notify(tx, [other], "relay_message", {
      interactionId: relayId,
      payload: { responseId },
      dedupe: (id) => `msg:${conversationId}:${id}:${windowStart}`,
    });
    const [pr] = await tx.execute<{ pseudo: string }>(sql`SELECT pseudo FROM profile WHERE account_id = ${c.actor.accountId}`);
    return {
      seq: m!.seq,
      id: m!.id,
      kind: "text" as const,
      author: { pseudo: pr?.pseudo ?? "", isMe: true, roles: c.actor.accountId === relay.initiatorId ? (["initiator"] as const).slice() : [] },
      body,
      hidden: false,
      createdAt: now.toISOString(),
    };
  });
}

export async function markPrivateRead(db: Db, actor: Actor, relayId: string, responseId: string, upToSeq: number, now: Date = new Date()) {
  await loadPrivate(db, actor, relayId, responseId, now);
  const conversationId = await ensurePrivateConversation(db, relayId, responseId);
  const [r] = await db.execute<{ max: string | null }>(sql`SELECT max(seq) AS max FROM conversation_message WHERE conversation_id = ${conversationId}`);
  await setReadSeq(db, conversationId, actor.accountId, Math.min(upToSeq, Number(r?.max ?? 0)), now);
}

/** Non lus par réponse, pour la fiche (initiateur : une ligne par candidat ; candidat : la sienne). */
export async function unreadByResponse(tx: Tx | Db, relayId: string, accountId: string): Promise<Map<string, number>> {
  const rows = await tx.execute<{ participation_id: string; unread: number }>(sql`
    SELECT cv.participation_id,
           (SELECT count(*)::int FROM conversation_message m
             WHERE m.conversation_id = cv.id AND m.seq > coalesce(r.last_read_seq, 0) AND m.kind = 'text'
               AND m.author_id IS DISTINCT FROM ${accountId} AND m.hidden_at IS NULL AND ${visibleAuthor(accountId)}) AS unread
    FROM conversation cv
    LEFT JOIN conversation_read r ON r.conversation_id = cv.id AND r.account_id = ${accountId}
    WHERE cv.interaction_id = ${relayId} AND cv.kind = 'private'`);
  return new Map(rows.map((r) => [r.participation_id, Number(r.unread)]));
}

export interface RelayConversationSummary {
  relayId: string;
  responseId: string;
  otherPseudo: string;
  commune: string;
  status: RelayStatus;
  isInitiator: boolean;
  canWrite: boolean;
  unread: number;
  lastMessage: { preview: string | null; system: boolean; at: string } | null;
}

/** Onglet Messages : conversations privées de relais du membre (comme initiateur ou comme candidat). */
export async function listRelayConversations(db: Db, actor: Actor, now: Date = new Date()): Promise<RelayConversationSummary[]> {
  const me = actor.accountId;
  const rows = await db.execute<{
    relay_id: string;
    response_id: string;
    initiator_id: string;
    respondent_id: string;
    other_pseudo: string;
    commune: string;
    department: string;
    status: RelayStatus;
    closed_at: Date | null;
    response_status: ResponseRow["status"];
    unread: number;
    last_body: string | null;
    last_kind: string | null;
    last_hidden: boolean | null;
    last_at: Date | null;
  }>(sql`
    SELECT i.id AS relay_id, pa.id AS response_id, i.initiator_id, pa.account_id AS respondent_id,
           op.pseudo AS other_pseudo, c.name AS commune, c.department, r.status, i.closed_at, rr.status AS response_status,
           (SELECT count(*)::int FROM conversation_message m
              WHERE m.conversation_id = cv.id AND m.seq > coalesce(rd.last_read_seq, 0) AND m.kind = 'text'
                AND m.author_id IS DISTINCT FROM ${me} AND m.hidden_at IS NULL AND ${visibleAuthor(me)}) AS unread,
           lm.body AS last_body, lm.kind AS last_kind, lm.hidden_at IS NOT NULL AS last_hidden, lm.created_at AS last_at
    FROM conversation cv
    JOIN participation pa ON pa.id = cv.participation_id
    JOIN relay_response rr ON rr.participation_id = pa.id
    JOIN interaction i ON i.id = pa.interaction_id
    JOIN relay_request r ON r.interaction_id = i.id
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
    relayId: r.relay_id,
    responseId: r.response_id,
    otherPseudo: r.other_pseudo,
    commune: `${r.commune} (${r.department})`,
    status: r.status,
    isInitiator: r.initiator_id === me,
    canWrite: privateCanWrite(r.status, r.closed_at ? new Date(r.closed_at) : null, { status: r.response_status } as ResponseRow, now),
    unread: Number(r.unread),
    lastMessage: r.last_at
      ? { preview: r.last_hidden ? null : truncate(r.last_body ?? "", 90), system: r.last_kind === "system", at: new Date(r.last_at).toISOString() }
      : null,
  }));
}
