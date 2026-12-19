import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { HeaderLinks } from "../components/header-links";
import { ApiError } from "../lib/api";
import { AuthProvider } from "../lib/auth";
import { useAppFonts } from "../lib/fonts";
import { colors, font } from "../lib/theme";

// Sur le web, la page est en français : sans cela, Chrome la croit en anglais et propose de la « traduire »,
// ce qui abîme des mots (« seau » devenu « eau »).
if (Platform.OS === "web" && typeof document !== "undefined") {
  document.documentElement.lang = "fr";
  document.documentElement.setAttribute("translate", "no");
}

export default function RootLayout() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          // Nouvelle tentative sur les erreurs réseau seulement, pas sur un refus métier.
          queries: { retry: (n, e) => n < 2 && (!(e instanceof ApiError) || e.status === 0 || e.status >= 500), staleTime: 15_000 },
        },
      }),
  );
  const fontsReady = useAppFonts();
  if (!fontsReady) return null;
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={client}>
        <AuthProvider>
          <StatusBar style="dark" />
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: colors.background },
              headerShadowVisible: false,
              headerTintColor: colors.ink,
              headerTitleStyle: { ...font("Rubik", 600), fontSize: 18 },
              contentStyle: { backgroundColor: colors.background },
              headerBackTitle: "Retour",
            }}
          >
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="(auth)" options={{ headerShown: false }} />
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="commander/index" options={{ title: "Commander ensemble", headerTitle: "", headerRight: HeaderLinks }} />
            <Stack.Screen name="commander/nouvelle" options={{ title: "Nouvelle commande" }} />
            <Stack.Screen name="commander/[id]/index" options={{ title: "Commande groupée" }} />
            <Stack.Screen name="commander/[id]/avancement" options={{ title: "Mon avancement" }} />
            <Stack.Screen name="notifications" options={{ title: "Mes notifications" }} />
            <Stack.Screen name="commander/[id]/conversation" options={{ title: "Conversation du groupe" }} />
            <Stack.Screen name="membre/[pseudo]" options={{ title: "Profil" }} />
            <Stack.Screen name="avis" options={{ title: "Laisser un avis" }} />
            <Stack.Screen name="legal/[doc]" options={{ title: "Conditions" }} />
            <Stack.Screen name="conditions" options={{ title: "Nos conditions évoluent", headerBackVisible: false }} />
            <Stack.Screen name="compte/fermer" options={{ title: "Fermer mon compte" }} />
            <Stack.Screen name="decisions" options={{ title: "Décisions me concernant" }} />
            <Stack.Screen name="relais/index" options={{ title: "Trouver un relais", headerTitle: "", headerRight: HeaderLinks }} />
            <Stack.Screen name="relais/nouvelle" options={{ title: "Demander un relais" }} />
            <Stack.Screen name="relais/[id]/index" options={{ title: "Demande de relais" }} />
            <Stack.Screen name="relais/[id]/conversation/[responseId]" options={{ title: "Conversation" }} />
            <Stack.Screen name="depanner/index" options={{ title: "Se dépanner", headerTitle: "", headerRight: HeaderLinks }} />
            <Stack.Screen name="depanner/nouvelle" options={{ title: "Nouvelle annonce" }} />
            <Stack.Screen name="depanner/[id]/index" options={{ title: "Annonce de dépannage" }} />
            <Stack.Screen name="depanner/[id]/conversation/[responseId]" options={{ title: "Conversation" }} />
            <Stack.Screen name="adopt/index" options={{ title: "Adopt my foal", headerTitle: "", headerRight: HeaderLinks }} />
            <Stack.Screen name="adopt/nouvelle" options={{ title: "Nouvelle annonce" }} />
            <Stack.Screen name="adopt/[id]/index" options={{ title: "Adopt my foal" }} />
            <Stack.Screen name="adopt/[id]/conversation/[responseId]" options={{ title: "Conversation" }} />
          </Stack>
        </AuthProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
