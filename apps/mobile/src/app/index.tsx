import { Redirect } from "expo-router";
import { Loading, Screen } from "../components/ui";
import { useAuth } from "../lib/auth";

/** Aiguillage : connexion, compte en validation, ou accueil. */
export default function Index() {
  const { state } = useAuth();
  if (state.status === "loading")
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  if (state.status === "signedOut") return <Redirect href="/connexion" />;
  if (state.me.status !== "validated") return <Redirect href="/attente" />;
  if (state.me.pendingDocuments?.length) return <Redirect href="/conditions" />;
  return <Redirect href="/(tabs)" />;
}
