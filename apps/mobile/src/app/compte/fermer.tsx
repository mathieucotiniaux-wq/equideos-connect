import { useMutation, useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { CRC_PHONE } from "@equideos/shared";
import { Button, Card, ErrorText, Field, Loading, P, Screen, SectionLabel, Title } from "../../components/ui";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { colors } from "../../lib/theme";

interface Blocker {
  service: "group_order" | "relay";
  interactionId: string;
  label: string;
}

/** Fermeture du compte, sans frais ni justification (CGU, article 2). */
export default function FermerCompte() {
  const { signOut } = useAuth();
  const [password, setPassword] = useState("");
  const q = useQuery({ queryKey: ["closure"], queryFn: () => api<{ blockers: Blocker[] }>("/v1/me/closure") });
  const close = useMutation({
    mutationFn: () => api("/v1/me/close", { method: "POST", body: { password } }),
    onSuccess: () => void signOut(),
  });
  if (q.isLoading) return <Loading />;
  const blockers = q.data?.blockers ?? [];
  return (
    <Screen>
      <Title>Fermer mon compte</Title>
      <P>
        Votre profil disparaît et vos contributions encore visibles sont attribuées à « Membre supprimé ». Vos annonces ouvertes sont annulées et vos réponses retirées.
        La loi nous oblige à garder votre nom 5 ans et vos coordonnées 1 an dans une archive fermée, puis tout est effacé.
      </P>
      {blockers.length ? (
        <Card accent={colors.danger}>
          <SectionLabel>À terminer d'abord</SectionLabel>
          <P small>Ces échanges engagent d'autres membres : terminez-les ou quittez-les avant de fermer votre compte.</P>
          {blockers.map((b) => (
            <Button key={b.interactionId} kind="link" label={b.label} onPress={() => router.push(b.service === "relay" ? `/relais/${b.interactionId}` : `/commander/${b.interactionId}`)} />
          ))}
        </Card>
      ) : (
        <Card>
          <Field label="Votre mot de passe" secureTextEntry value={password} onChangeText={setPassword} autoComplete="current-password" help="Pour confirmer que c'est bien vous." />
          {close.error ? <ErrorText>{close.error instanceof ApiError ? close.error.message : "Fermeture impossible."}</ErrorText> : null}
          <Button kind="danger" label="Fermer définitivement mon compte" disabled={!password} busy={close.isPending} onPress={() => close.mutate()} />
        </Card>
      )}
      <P small muted>Une question avant de partir ? Service client : {CRC_PHONE}</P>
    </Screen>
  );
}
