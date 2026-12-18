import { useQuery } from "@tanstack/react-query";
import { Redirect } from "expo-router";
import { Tabs } from "expo-router/tabs";
import { Text, type ColorValue } from "react-native";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { usePushNotifications } from "../../lib/push";
import type { ConversationSummary } from "../../lib/types";
import { colors } from "../../lib/theme";

const icon = (glyph: string) => ({ color }: { color: ColorValue }) => <Text style={{ color, fontSize: 18 }}>{glyph}</Text>;

/** Cinq onglets décidés le 17/12 : Accueil, Carte, Activité, Messages, Profil. */
export default function TabsLayout() {
  const { state } = useAuth();
  const ready = state.status === "signedIn" && state.me.status === "validated";
  const conversations = useQuery({
    queryKey: ["conversations"],
    queryFn: () => api<{ items: ConversationSummary[] }>("/v1/conversations"),
    enabled: ready,
    refetchInterval: 60_000,
  });
  const relayConversations = useQuery({
    queryKey: ["relay-conversations"],
    queryFn: () => api<{ items: { unread: number }[] }>("/v1/relays/conversations"),
    enabled: ready,
    refetchInterval: 60_000,
  });
  const helpConversations = useQuery({
    queryKey: ["help-conversations"],
    queryFn: () => api<{ items: { unread: number }[] }>("/v1/help/conversations"),
    enabled: ready,
    refetchInterval: 60_000,
  });
  const foalConversations = useQuery({
    queryKey: ["foal-conversations"],
    queryFn: () => api<{ items: { unread: number }[] }>("/v1/foals/conversations"),
    enabled: ready,
    refetchInterval: 60_000,
  });
  usePushNotifications(ready);
  const unread =
    (conversations.data?.items.reduce((n, c) => n + c.unread, 0) ?? 0) + (relayConversations.data?.items.reduce((n, c) => n + c.unread, 0) ?? 0) +
    (helpConversations.data?.items.reduce((n, c) => n + c.unread, 0) ?? 0) +
    (foalConversations.data?.items.reduce((n, c) => n + c.unread, 0) ?? 0);
  if (state.status === "signedOut") return <Redirect href="/connexion" />;
  if (state.status === "signedIn" && state.me.status !== "validated") return <Redirect href="/attente" />;
  if (state.status === "signedIn" && state.me.pendingDocuments?.length) return <Redirect href="/conditions" />;
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.orangeText,
        tabBarInactiveTintColor: colors.muted,
        headerStyle: { backgroundColor: colors.background },
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Accueil", tabBarIcon: icon("⌂") }} />
      <Tabs.Screen name="carte" options={{ title: "Carte", tabBarIcon: icon("◎") }} />
      <Tabs.Screen name="activite" options={{ title: "Activité", tabBarIcon: icon("☰") }} />
      <Tabs.Screen
        name="messages"
        options={{ title: "Messages", tabBarIcon: icon("✉"), tabBarBadge: unread ? (unread > 99 ? "99+" : unread) : undefined, tabBarBadgeStyle: { backgroundColor: colors.orange, color: colors.ink } }}
      />
      <Tabs.Screen name="profil" options={{ title: "Profil", tabBarIcon: icon("◯") }} />
    </Tabs>
  );
}
