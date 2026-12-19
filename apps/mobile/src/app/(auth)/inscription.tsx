import { Stack, router } from "expo-router";
import { useState } from "react";
import { Pressable, Switch, View } from "react-native";
import { Text } from "../../components/text";
import { Button, Card, ErrorText, Field, P, Screen, Title } from "../../components/ui";
import { api, ApiError } from "../../lib/api";
import { colors } from "../../lib/theme";

/** Inscription : le compte est ensuite validé par le service client (CRC). */
export default function Inscription() {
  const [form, setForm] = useState({ firstName: "", lastName: "", phone: "", customerNumber: "", pseudo: "", email: "", password: "", birthDate: "", postalCode: "" });
  const [communes, setCommunes] = useState<{ insee: string; name: string }[]>([]);
  const [communeInsee, setCommuneInsee] = useState<string | null>(null);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [professional, setProfessional] = useState(false);
  const [newsletter, setNewsletter] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const onPostalCode = async (v: string) => {
    set("postalCode")(v);
    setCommunes([]);
    setCommuneInsee(null);
    if (/^\d{5}$/.test(v)) {
      const res = await api<{ items: { insee: string; name: string }[] }>(`/v1/communes?postal_code=${v}`).catch(() => ({ items: [] }));
      setCommunes(res.items);
      setCommuneInsee(res.items[0]?.insee ?? null);
    }
  };

  // Saisie JJ/MM/AAAA, envoyée au format AAAA-MM-JJ ; seule la mention « majeur » est conservée.
  const birthIso = (() => {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(form.birthDate);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
  })();

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/v1/auth/register", {
        method: "POST",
        body: {
          firstName: form.firstName,
          lastName: form.lastName,
          phone: form.phone.trim() || undefined,
          customerNumber: form.customerNumber.trim() || undefined,
          pseudo: form.pseudo, email: form.email.trim(), password: form.password, birthDate: birthIso, postalCode: form.postalCode, communeInsee: communeInsee ?? undefined, acceptTerms, newsletter, professional },
      });
      router.replace("/connexion");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Inscription impossible.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: "Créer mon compte" }} />
      <Title>Créer mon compte</Title>
      <Card>
        <Field label="Prénom" autoComplete="given-name" value={form.firstName} onChangeText={set("firstName")} />
        <Field label="Nom" autoComplete="family-name" value={form.lastName} onChangeText={set("lastName")} help="Visibles uniquement du service client d'Équidéos, jamais des autres membres." />
        <Field label="Pseudo" autoCapitalize="none" value={form.pseudo} onChangeText={set("pseudo")} help="Visible des autres membres." />
        <Field label="E-mail" keyboardType="email-address" autoCapitalize="none" autoComplete="email" value={form.email} onChangeText={set("email")} />
        <Field label="Mot de passe" secureTextEntry autoComplete="new-password" value={form.password} onChangeText={set("password")} help="10 caractères minimum." />
        <Field label="Date de naissance" placeholder="JJ/MM/AAAA" value={form.birthDate} onChangeText={set("birthDate")} help="Réservé aux majeurs. Seule la mention « majeur » est conservée." />
        <Field label="Code postal" keyboardType="number-pad" maxLength={5} value={form.postalCode} onChangeText={onPostalCode} help="Seule votre commune est montrée, jamais votre adresse." />
        {communes.length > 1 ? (
          <View style={{ gap: 4 }}>
            <P small>Commune</P>
            {communes.map((c) => (
              <Pressable key={c.insee} accessibilityRole="radio" accessibilityState={{ checked: c.insee === communeInsee }} onPress={() => setCommuneInsee(c.insee)} style={{ minHeight: 44, justifyContent: "center" }}>
                <Text style={{ color: colors.ink, fontWeight: c.insee === communeInsee ? "700" : "400" }}>
                  {c.insee === communeInsee ? "● " : "○ "}
                  {c.name}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : communes[0] ? (
          <P small muted>{communes[0].name}</P>
        ) : null}
        <Field label="Téléphone (facultatif)" keyboardType="phone-pad" autoComplete="tel" value={form.phone} onChangeText={set("phone")} help="Seul le service client peut vous appeler, par exemple pour valider votre compte." />
        <Field label="N° client Équidéos (facultatif)" autoCapitalize="characters" value={form.customerNumber} onChangeText={set("customerNumber")} help="Inutile pour profiter des services : il aide seulement le service client à vous reconnaître." />
        <Toggle label="J'agis pour mon activité professionnelle (éleveur, pension, centre équestre…)" value={professional} onChange={setProfessional} />
        <Toggle label="J'accepte les conditions générales d'utilisation et la politique de confidentialité" value={acceptTerms} onChange={setAcceptTerms} />
        <View style={{ flexDirection: "row", gap: 16, flexWrap: "wrap" }}>
          <Text accessibilityRole="link" style={{ color: colors.orangeText, textDecorationLine: "underline" }} onPress={() => router.push("/legal/cgu")}>Lire les CGU</Text>
          <Text accessibilityRole="link" style={{ color: colors.orangeText, textDecorationLine: "underline" }} onPress={() => router.push("/legal/privacy")}>Lire la politique de confidentialité</Text>
        </View>
        <Toggle label="Recevoir les actualités d'Équidéos (facultatif)" value={newsletter} onChange={setNewsletter} />
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button label="Créer mon compte" onPress={submit} busy={busy} disabled={!acceptTerms || !birthIso || !communeInsee || !form.firstName.trim() || !form.lastName.trim()} />
      </Card>
      <P small muted>Votre compte sera validé par le service client d'Équidéos avant d'accéder aux services.</P>
    </Screen>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} trackColor={{ true: colors.orange }} />
      <Text style={{ flex: 1, color: colors.ink }}>{label}</Text>
    </View>
  );
}
