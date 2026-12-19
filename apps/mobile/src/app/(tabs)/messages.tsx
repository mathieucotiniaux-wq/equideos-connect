import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../components/text";
import { Card, ErrorState, Loading, P, StatusBadge } from "../../components/ui";
import { api } from "../../lib/api";
import { colors, fonts, space } from "../../lib/theme";
import { formatMessageTime } from "../../lib/time";
import type {
  ConversationSummary,
  HelpConversationSummary,
  FoalConversationSummary,
  RelayConversationSummary,
} from "../../lib/types";
import { FOAL_KIND_LABELS, FOAL_STATUS_LABELS, HELP_STATUS_LABELS, RELAY_STATUS_LABELS } from "@equideos/shared";

type Row =
  | { kind: "group"; at: string; c: ConversationSummary }
  | { kind: "relay"; at: string; c: RelayConversationSummary }
  | { kind: "help"; at: string; c: HelpConversationSummary }
  | { kind: "foal"; at: string; c: FoalConversationSummary };

/** Conversations de groupe (commandes) et conversations privées (relais, dépannage), les plus récentes d'abord. */
export default function Messages() {
  const groups = useQuery({
    queryKey: ["conversations"],
    queryFn: () => api<{ items: ConversationSummary[] }>("/v1/conversations"),
    refetchInterval: 30_000,
  });
  const relays = useQuery({
    queryKey: ["relay-conversations"],
    queryFn: () =>
      api<{ items: RelayConversationSummary[] }>("/v1/relays/conversations"),
    refetchInterval: 30_000,
  });
  const helps = useQuery({
    queryKey: ["help-conversations"],
    queryFn: () =>
      api<{ items: HelpConversationSummary[] }>("/v1/help/conversations"),
    refetchInterval: 30_000,
  });
  const foals = useQuery({
    queryKey: ["foal-conversations"],
    queryFn: () => api<{ items: FoalConversationSummary[] }>("/v1/foals/conversations"),
    refetchInterval: 30_000,
  });
  const rows: Row[] | undefined =
    groups.data && relays.data && helps.data && foals.data
      ? [
          ...groups.data.items.map((c) => ({
            kind: "group" as const,
            at: c.lastMessage?.at ?? "",
            c,
          })),
          ...relays.data.items.map((c) => ({
            kind: "relay" as const,
            at: c.lastMessage?.at ?? "",
            c,
          })),
          ...helps.data.items.map((c) => ({
            kind: "help" as const,
            at: c.lastMessage?.at ?? "",
            c,
          })),
          ...foals.data.items.map((c) => ({
            kind: "foal" as const,
            at: c.lastMessage?.at ?? "",
            c,
          })),
        ].sort((a, b) => b.at.localeCompare(a.at))
      : undefined;
  const q = {
    isLoading: groups.isLoading || relays.isLoading || helps.isLoading || foals.isLoading,
    isRefetching: groups.isRefetching || relays.isRefetching || helps.isRefetching || foals.isRefetching,
    error: groups.error ?? relays.error ?? helps.error ?? foals.error,
    data: rows ? { items: rows } : undefined,
    refetch: async () => {
      await Promise.all([groups.refetch(), relays.refetch(), helps.refetch(), foals.refetch()]);
    },
  };
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{
        padding: space(2),
        gap: space(2),
        maxWidth: 720,
        width: "100%",
        alignSelf: "center",
      }}
      refreshControl={
        <RefreshControl
          refreshing={q.isRefetching}
          onRefresh={() => void q.refetch()}
        />
      }
    >
      {q.isLoading ? <Loading /> : null}
      {q.error ? (
        <ErrorState
          message={(q.error as Error).message}
          onRetry={() => void q.refetch()}
        />
      ) : null}
      {q.data && q.data.items.length === 0 ? (
        <Card>
          <P>Aucune conversation pour l'instant.</P>
          <P muted small>
            Chaque commande groupée a sa conversation de groupe ; chaque réponse
            à une demande de relais ouvre une conversation à deux.
          </P>
        </Card>
      ) : null}
      {q.data?.items.map((row) =>
        row.kind === "relay" ? (
          <PrivateRow
            key={row.c.responseId}
            c={row.c}
            color={colors.green}
            title={`${row.c.otherPseudo} · relais ${row.c.commune}`}
            status={RELAY_STATUS_LABELS[row.c.status]}
            href={`/relais/${row.c.relayId}/conversation/${row.c.responseId}`}
          />
        ) : row.kind === "help" ? (
          <PrivateRow
            key={row.c.responseId}
            c={row.c}
            color={colors.blue}
            title={`${row.c.otherPseudo} · ${row.c.product}`}
            status={`Dépannage ${row.c.commune} · ${HELP_STATUS_LABELS[row.c.status].toLowerCase()}`}
            href={`/depanner/${row.c.helpId}/conversation/${row.c.responseId}`}
          />
        ) : row.kind === "foal" ? (
          <PrivateRow
            key={row.c.responseId}
            c={row.c}
            color={colors.teal}
            title={`${row.c.otherPseudo} · ${FOAL_KIND_LABELS[row.c.kind]}`}
            status={`Adopt my foal ${row.c.commune} · ${FOAL_STATUS_LABELS[row.c.status].toLowerCase()}`}
            href={`/adopt/${row.c.foalId}/conversation/${row.c.responseId}`}
          />
        ) : (
          <GroupRow key={row.c.orderId} c={row.c} />
        ),
      )}
    </ScrollView>
  );
}

function GroupRow({ c }: { c: ConversationSummary }) {
  return (
    <Pressable
      key={c.orderId}
      accessibilityRole="button"
      accessibilityLabel={`Conversation ${c.ecCode}, ${c.commune}${c.unread ? `, ${c.unread} non lus` : ""}`}
      onPress={() => router.push(`/commander/${c.orderId}/conversation`)}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: space(1),
            flexWrap: "wrap",
          }}
        >
          <Text style={[styles.title, c.unread ? { fontWeight: "800" } : null]}>
            Commande {c.commune}
          </Text>
          <StatusBadge status={c.status} />
        </View>
        <Text style={styles.preview} numberOfLines={1}>
          {c.lastMessage
            ? (c.lastMessage.preview ?? "Message masqué")
            : "Pas encore de message"}
        </Text>
        <Text style={styles.meta}>
          {c.ecCode}
          {c.lastMessage ? ` · ${formatMessageTime(c.lastMessage.at)}` : ""}
          {c.canWrite ? "" : " · lecture seule"}
        </Text>
      </View>
      {c.unread ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>
            {c.unread > 99 ? "99+" : c.unread}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** Conversation privée à deux (relais, dépannage), à la couleur du service. */
function PrivateRow({
  c,
  color,
  title,
  status,
  href,
}: {
  c: { otherPseudo: string; unread: number; canWrite: boolean; lastMessage: { preview: string | null; at: string } | null };
  color: string;
  title: string;
  status: string;
  href: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Conversation : ${title}${c.unread ? `, ${c.unread} non lus` : ""}`}
      onPress={() => router.push(href as never)}
      style={({ pressed }) => [styles.row, { borderLeftWidth: 4, borderLeftColor: color }, pressed && { opacity: 0.8 }]}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={[styles.title, c.unread ? { fontWeight: "800" } : null]}>{title}</Text>
        <Text style={styles.preview} numberOfLines={1}>
          {c.lastMessage ? (c.lastMessage.preview ?? "Message masqué") : "Pas encore de message"}
        </Text>
        <Text style={styles.meta}>
          {status}
          {c.lastMessage ? ` · ${formatMessageTime(c.lastMessage.at)}` : ""}
          {c.canWrite ? "" : " · lecture seule"}
        </Text>
      </View>
      {c.unread ? (
        <View style={[styles.badge, { backgroundColor: color }]}>
          <Text style={[styles.badgeText, { color: "#FFFFFF" }]}>{c.unread > 99 ? "99+" : c.unread}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space(1.5),
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space(2),
    minHeight: 72,
  },
  title: { fontSize: fonts.body, fontWeight: "600", color: colors.ink },
  preview: { fontSize: fonts.small, color: colors.ink },
  meta: { fontSize: 12, color: colors.muted },
  badge: {
    minWidth: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.orange,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  badgeText: { color: "#1C2127", fontWeight: "700", fontSize: 13 },
});
