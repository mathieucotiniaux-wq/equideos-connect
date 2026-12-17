import { Stack, router } from "expo-router";
import { useState } from "react";
import { CRC_PHONE } from "@equideos/shared";
import { Button, Card, ErrorText, Field, P, Screen, Title } from "../../components/ui";
import { ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";

export default function Connexion() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim(), password);
      router.replace("/");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Connexion impossible.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: "Connexion" }} />
      <Title>Équidéos Connect</Title>
      <P muted>Entre propriétaires de chevaux, on s'entraide près de chez soi.</P>
      <Card>
        <Field label="E-mail" autoComplete="email" keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={setEmail} />
        <Field label="Mot de passe" secureTextEntry autoComplete="current-password" value={password} onChangeText={setPassword} onSubmitEditing={submit} />
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button label="Se connecter" onPress={submit} busy={busy} disabled={!email || !password} />
      </Card>
      <Button kind="secondary" label="Créer mon compte" onPress={() => router.push("/inscription")} />
      <P small muted>
        Une question ? Le service client répond au {CRC_PHONE}.
      </P>
    </Screen>
  );
}
