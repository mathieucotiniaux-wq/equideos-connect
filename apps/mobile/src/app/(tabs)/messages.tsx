import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { Card, ErrorState, Loading, P, StatusBadge } from "../../components/ui";
import { api } from "../../lib/api";
import { colors, fonts, space } from "../../lib/theme";
import { formatMessageTime } from "../../lib/time";
import type { ConversationSummary } from "../../lib/types";

/** Une conversation de groupe par commande groupée ; les non lus d'abord visibles par leur pastille. */
export default function Messages() {
  const q = useQuery({
    queryKey: ["conversations"],
    queryFn: () => api<{ items: ConversationSummary[] }>("/v1/conversations"),
    refetchInterval: 30_000,
  });
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: space(2), gap: space(2), maxWidth: 720, width: "100%", alignSelf: "center" }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}
    >
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}
      {q.data && q.data.items.length === 0 ? (
        <Card>
          <P>Aucune conversation pour l'instant.</P>
          <P muted small>Chaque commande groupée que vous rejoignez ou créez a sa conversation, réservée à ses participants.</P>
        </Card>
      ) : null}
      {q.data?.items.map((c) => (
        <Pressable
          key={c.orderId}
          accessibilityRole="button"
          accessibilityLabel={`Conversation ${c.ecCode}, ${c.commune}${c.unread ? `, ${c.unread} non lus` : ""}`}
          onPress={() => router.push(`/commander/${c.orderId}/conversation`)}
          style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]}
        >
          <View style={{ flex: 1, gap: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space(1), flexWrap: "wrap" }}>
              <Text style={[styles.title, c.unread ? { fontWeight: "800" } : null]}>Commande {c.commune}</Text>
              <StatusBadge status={c.status} />
            </View>
            <Text style={styles.preview} numberOfLines={1}>
              {c.lastMessage ? (c.lastMessage.preview ?? "Message masqué") : "Pas encore de message"}
            </Text>
            <Text style={styles.meta}>
              {c.ecCode}
              {c.lastMessage ? ` · ${formatMessageTime(c.lastMessage.at)}` : ""}
              {c.canWrite ? "" : " · lecture seule"}
            </Text>
          </View>
          {c.unread ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{c.unread > 99 ? "99+" : c.unread}</Text>
            </View>
          ) : null}
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space(1.5), backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: space(2), minHeight: 72 },
  title: { fontSize: fonts.body, fontWeight: "600", color: colors.ink },
  preview: { fontSize: fonts.small, color: colors.ink },
  meta: { fontSize: 12, color: colors.muted },
  badge: { minWidth: 26, height: 26, borderRadius: 13, backgroundColor: colors.orange, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  badgeText: { color: "#1C2127", fontWeight: "700", fontSize: 13 },
});
