import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View, type ScrollViewInstance } from "react-native";
import { Text } from "./text";
import { SafeAreaView } from "react-native-safe-area-context";
import { MESSAGE_MAX_LENGTH } from "@equideos/shared";
import { Button, ErrorState, ErrorText, Field, Loading, P } from "./ui";
import { api, ApiError } from "../lib/api";
import { colors, fonts, space } from "../lib/theme";
import { formatMessageTime } from "../lib/time";
import type { MessagePage, MessageView } from "../lib/types";

/** Pas de temps réel en V1 : la conversation ouverte s'actualise toutes les 10 secondes. */
const POLL_MS = 10_000;

export interface ConversationViewProps {
  /** Chemin des messages, par ex. « /v1/group-orders/<id>/messages ». */
  endpoint: string;
  /** Requêtes à actualiser quand des messages sont lus (fiche, onglet Messages). */
  invalidate: unknown[][];
  note: string;
  placeholder: string;
  closedNote: string;
  /** Couleur de fond de mes bulles (couleur du service). */
  mineColor?: string;
  onPage?: (page: MessagePage & Record<string, unknown>) => void;
}

/** Conversation (de groupe ou privée) : pas de temps réel en V1, actualisation toutes les 10 secondes. */
export function ConversationView({ endpoint, invalidate, note, placeholder, closedNote, mineColor = colors.orangeSoft, onPage }: ConversationViewProps) {
  const qc = useQueryClient();
  const scroller = useRef<ScrollViewInstance>(null);
  const latest = useQuery({
    queryKey: ["messages", endpoint],
    queryFn: () => api<MessagePage & Record<string, unknown>>(endpoint),
    refetchInterval: POLL_MS,
  });
  const [older, setOlder] = useState<MessageView[]>([]);
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reporting, setReporting] = useState<MessageView | null>(null);
  const [reason, setReason] = useState("");
  const [reported, setReported] = useState<Set<string>>(new Set());

  const messages = useMemo(() => {
    const bySeq = new Map<number, MessageView>();
    for (const m of [...older, ...(latest.data?.items ?? [])]) bySeq.set(m.seq, m);
    return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  }, [older, latest.data]);
  const lastSeq = messages.at(-1)?.seq ?? 0;

  // Tout ce qui est affiché est lu ; la fiche et l'onglet Messages se mettent à jour.
  useEffect(() => {
    if (!lastSeq || !latest.data || lastSeq <= latest.data.lastReadSeq) return;
    void api(`${endpoint}/read`, { method: "POST", body: { upToSeq: lastSeq } }).then(() => {
      for (const key of invalidate) void qc.invalidateQueries({ queryKey: key });
    });
  }, [lastSeq, latest.data, endpoint, qc]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (latest.data) onPage?.(latest.data);
  }, [latest.data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (latest.isLoading) return <Loading />;
  if (latest.error || !latest.data)
    return (
      <View style={{ padding: space(2) }}>
        <ErrorState message={(latest.error as Error)?.message ?? "Conversation indisponible."} onRetry={() => void latest.refetch()} />
      </View>
    );
  const page = latest.data;
  const hasMore = olderHasMore ?? page.hasMore;

  const loadOlder = async () => {
    const first = messages[0];
    if (!first) return;
    setLoadingOlder(true);
    try {
      const res = await api<MessagePage>(`${endpoint}?before=${first.seq}`);
      setOlder((prev) => [...res.items, ...prev]);
      setOlderHasMore(res.hasMore);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Chargement impossible.");
    } finally {
      setLoadingOlder(false);
    }
  };

  const send = async () => {
    const body = draft.trim();
    if (!body) return;
    setSending(true);
    setError(null);
    try {
      await api(endpoint, { method: "POST", body: { body } });
      setDraft("");
      await latest.refetch();
      setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 50);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Envoi impossible. Votre message est conservé, réessayez.");
    } finally {
      setSending(false);
    }
  };

  const report = async () => {
    if (!reporting) return;
    try {
      await api(`/v1/messages/${reporting.id}/report`, { method: "POST", body: { reason: reason.trim() } });
      setReported((s) => new Set(s).add(reporting.id));
      setReporting(null);
      setReason("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Signalement impossible.");
    }
  };

  return (
    <SafeAreaView style={styles.screen} edges={["left", "right", "bottom"]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
        <ScrollView
          ref={scroller}
          contentContainerStyle={styles.list}
          onContentSizeChange={() => {
            if (older.length === 0) scroller.current?.scrollToEnd({ animated: false });
          }}
        >
          <P small muted style={{ textAlign: "center" }}>
            {note}
          </P>
          {hasMore ? <Button kind="link" label="Voir les messages précédents" busy={loadingOlder} onPress={() => void loadOlder()} /> : null}
          {messages.length === 0 ? <P muted style={{ textAlign: "center" }}>Aucun message pour l'instant.</P> : null}
          {messages.map((m) => (
            <Bubble key={m.seq} m={m} mineColor={mineColor} reported={reported.has(m.id)} onReport={() => setReporting(m)} />
          ))}
        </ScrollView>

        {reporting ? (
          <View style={styles.composer}>
            <P small>Signaler le message de {reporting.author?.pseudo} au service client :</P>
            <Field label="Motif" value={reason} onChangeText={setReason} placeholder="Ex. propos insultants" />
            <View style={{ flexDirection: "row", gap: space(1) }}>
              <View style={{ flex: 1 }}>
                <Button label="Annuler" kind="secondary" onPress={() => setReporting(null)} />
              </View>
              <View style={{ flex: 1 }}>
                <Button label="Signaler" kind="danger" disabled={reason.trim().length < 5} onPress={() => void report()} />
              </View>
            </View>
          </View>
        ) : page.canWrite ? (
          <View style={styles.composer}>
            {error ? <ErrorText>{error}</ErrorText> : null}
            <View style={{ flexDirection: "row", gap: space(1), alignItems: "flex-end" }}>
              <TextInput
                accessibilityLabel="Votre message"
                placeholder={placeholder}
                placeholderTextColor={colors.muted}
                multiline
                maxLength={MESSAGE_MAX_LENGTH}
                value={draft}
                onChangeText={setDraft}
                style={styles.input}
              />
              <View style={{ width: 110 }}>
                <Button label="Envoyer" busy={sending} disabled={!draft.trim()} onPress={() => void send()} />
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.composer}>
            <P small muted>{closedNote}</P>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Bubble({ m, mineColor, reported, onReport }: { m: MessageView; mineColor: string; reported: boolean; onReport: () => void }) {
  if (m.kind === "system")
    return (
      <View style={styles.system} accessibilityRole="text">
        <Text style={styles.systemText}>{m.body}</Text>
        <Text style={styles.meta}>{formatMessageTime(m.createdAt)}</Text>
      </View>
    );
  const mine = m.author?.isMe === true;
  const role = m.author?.roles.includes("initiator") ? " · initiateur" : m.author?.roles.includes("receiver") ? " · réceptionnaire" : "";
  return (
    <View style={[styles.bubbleRow, mine ? { alignItems: "flex-end" } : { alignItems: "flex-start" }]}>
      {!mine ? (
        <Text style={styles.author}>
          {m.author?.pseudo}
          <Text style={styles.meta}>{role}</Text>
        </Text>
      ) : null}
      <View style={[styles.bubble, mine ? [styles.bubbleMine, { backgroundColor: mineColor }] : styles.bubbleOther]}>
        {m.hidden ? <Text style={[styles.body, { fontStyle: "italic", color: colors.muted }]}>Message masqué par le service client.</Text> : <Text style={styles.body}>{m.body}</Text>}
      </View>
      <View style={{ flexDirection: "row", gap: space(1), alignItems: "center" }}>
        <Text style={styles.meta}>{formatMessageTime(m.createdAt)}</Text>
        {!mine && !m.hidden ? (
          reported ? (
            <Text style={styles.meta}>· signalé</Text>
          ) : (
            <Pressable accessibilityRole="button" accessibilityLabel={`Signaler le message de ${m.author?.pseudo}`} onPress={onReport} hitSlop={12}>
              <Text style={[styles.meta, { textDecorationLine: "underline" }]}>Signaler</Text>
            </Pressable>
          )
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { padding: space(2), gap: space(1.5), width: "100%", maxWidth: 720, alignSelf: "center" },
  system: { alignItems: "center", paddingVertical: space(0.5) },
  systemText: { fontSize: fonts.small, color: colors.muted, textAlign: "center" },
  bubbleRow: { gap: 2 },
  author: { fontSize: fonts.small, fontWeight: "700", color: colors.ink },
  bubble: { maxWidth: "85%", borderRadius: 14, paddingVertical: space(1), paddingHorizontal: space(1.5) },
  bubbleMine: { backgroundColor: colors.orangeSoft, borderBottomRightRadius: 4 },
  bubbleOther: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderBottomLeftRadius: 4 },
  body: { fontSize: fonts.body, color: colors.ink, lineHeight: 22 },
  meta: { fontSize: 12, color: colors.muted, fontWeight: "400" },
  composer: { borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card, padding: space(1.5), gap: space(1), width: "100%" },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 140,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: space(1.5),
    paddingVertical: space(1),
    fontSize: fonts.body,
    color: colors.ink,
    backgroundColor: colors.background,
  },
});
