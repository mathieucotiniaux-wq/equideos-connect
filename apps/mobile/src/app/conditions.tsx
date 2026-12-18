import { useMutation } from "@tanstack/react-query";
import { router } from "expo-router";
import { LEGAL_TITLES, type LegalDocument } from "@equideos/shared";
import { Button, Card, ErrorText, P, Screen, Title } from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

/** Nouvelle version des CGU ou de la politique de confidentialité : l'accord est redemandé. */
export default function Conditions() {
  const { state, refresh, signOut } = useAuth();
  const pending: LegalDocument[] = state.status === "signedIn" ? (state.me.pendingDocuments ?? []) : [];
  const accept = useMutation({
    mutationFn: () => api("/v1/me/consents", { method: "POST", body: { documents: pending } }),
    onSuccess: async () => {
      await refresh();
      router.replace("/");
    },
  });
  return (
    <Screen>
      <Title>Nos conditions évoluent</Title>
      <P>Pour continuer à utiliser Équidéos Connect, lisez et acceptez la nouvelle version de :</P>
      <Card>
        {pending.map((d) => (
          <Button key={d} kind="link" label={LEGAL_TITLES[d]} onPress={() => router.push(`/legal/${d}`)} />
        ))}
      </Card>
      <P small muted>Si vous ne souhaitez pas les accepter, vous pouvez fermer votre compte sans frais depuis votre profil.</P>
      {accept.error ? <ErrorText>{(accept.error as Error).message}</ErrorText> : null}
      <Button label="J'accepte" busy={accept.isPending} disabled={pending.length === 0} onPress={() => accept.mutate()} />
      <Button kind="secondary" label="Fermer mon compte" onPress={() => router.push("/compte/fermer")} />
      <Button kind="link" label="Se déconnecter" onPress={() => void signOut()} />
    </Screen>
  );
}
