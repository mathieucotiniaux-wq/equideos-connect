import { useQuery } from "@tanstack/react-query";
import { Redirect } from "expo-router";
import { Tabs } from "expo-router/tabs";
import { Platform, View } from "react-native";
import { BrandBar } from "../../components/brand";
import { Icon, type IconName } from "../../components/icon";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { usePushNotifications } from "../../lib/push";
import type { ConversationSummary } from "../../lib/types";
import { colors, font, hexA, shadow } from "../../lib/theme";

/** Picto d'onglet : plein sur une pastille orange pâle quand l'onglet est actif. */
const icon =
  (name: IconName) =>
  ({ focused }: { focused: boolean }) => (
    <View style={{ width: 52, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: focused ? hexA(colors.orange, 0.16) : "transparent" }}>
      <Icon name={name} size={22} weight={focused ? "fill" : "regular"} color={focused ? colors.ink : colors.muted} />
    </View>
  );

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
        tabBarActiveTintColor: colors.ink,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: { ...font("Nunito", 700), fontSize: 11 },
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border, paddingTop: 6, ...(Platform.OS === "web" ? { height: 68, paddingBottom: 8 } : null), ...shadow.raised },
        header: ({ options, route }) => <BrandBar title={route.name === "index" ? undefined : options.title} />,
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Accueil", tabBarIcon: icon("House") }} />
      <Tabs.Screen name="carte" options={{ title: "Carte", tabBarIcon: icon("MapTrifold") }} />
      <Tabs.Screen name="activite" options={{ title: "Activité", tabBarIcon: icon("ListChecks") }} />
      <Tabs.Screen
        name="messages"
        options={{ title: "Messages", tabBarIcon: icon("ChatCircle"), tabBarBadge: unread ? (unread > 99 ? "99+" : unread) : undefined, tabBarBadgeStyle: { backgroundColor: colors.orange, color: colors.ink } }}
      />
      <Tabs.Screen name="profil" options={{ title: "Profil", tabBarIcon: icon("User") }} />
    </Tabs>
  );
}
