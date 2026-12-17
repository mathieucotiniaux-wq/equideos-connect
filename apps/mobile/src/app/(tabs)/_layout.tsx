import { Redirect } from "expo-router";
import { Tabs } from "expo-router/tabs";
import { Text, type ColorValue } from "react-native";
import { useAuth } from "../../lib/auth";
import { colors } from "../../lib/theme";

const icon = (glyph: string) => ({ color }: { color: ColorValue }) => <Text style={{ color, fontSize: 18 }}>{glyph}</Text>;

/** Cinq onglets décidés le 17/12 : Accueil, Carte, Activité, Messages, Profil. */
export default function TabsLayout() {
  const { state } = useAuth();
  if (state.status === "signedOut") return <Redirect href="/connexion" />;
  if (state.status === "signedIn" && state.me.status !== "validated") return <Redirect href="/attente" />;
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
      <Tabs.Screen name="messages" options={{ title: "Messages", tabBarIcon: icon("✉") }} />
      <Tabs.Screen name="profil" options={{ title: "Profil", tabBarIcon: icon("◯") }} />
    </Tabs>
  );
}
