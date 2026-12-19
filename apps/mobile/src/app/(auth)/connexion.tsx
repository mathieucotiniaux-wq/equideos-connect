import { Stack, router } from "expo-router";
import { useState } from "react";
import { CRC_PHONE } from "@equideos/shared";
import { LinearGradient } from "expo-linear-gradient";
import { View } from "react-native";
import { BrandLockup, EquideosLinkButton } from "../../components/brand";
import { Text } from "../../components/text";
import { Button, Card, ErrorText, Field, P, Screen } from "../../components/ui";
import { BASELINE, colors, font, hexA } from "../../lib/theme";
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
      <Stack.Screen options={{ title: "Connexion", headerShown: false }} />
      <LinearGradient pointerEvents="none" colors={[hexA(colors.orange, 0.18), hexA(colors.orange, 0)]} style={{ position: "absolute", left: -40, right: -40, top: -16, height: 320 }} />
      <View style={{ paddingTop: 48, gap: 18, marginBottom: 8 }}>
        <BrandLockup size={56} />
        <Text style={[font("Rubik", 600), { fontSize: 30, lineHeight: 36, color: colors.ink, letterSpacing: -0.4 }]} accessibilityRole="header">
          {BASELINE}
        </Text>
        <P muted>Commander ensemble, trouver un relais, se dépanner entre voisins et Adopt my foal : la communauté des propriétaires de chevaux.</P>
      </View>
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
      <View style={{ alignItems: "flex-start" }}>
        <EquideosLinkButton />
      </View>
    </Screen>
  );
}
