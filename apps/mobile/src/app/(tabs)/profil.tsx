import { CRC_PHONE, PROFILE_ACTIVITIES, PROFILE_ACTIVITY_LABELS, type ProfileActivity } from "@equideos/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Platform, Pressable, Share, Switch, View } from "react-native";
import { Text } from "../../components/text";
import { TrustCountersView } from "../../components/trust-counters";
import { api, ApiError } from "../../lib/api";
import type { Me, PublicProfile } from "../../lib/types";
import { Button, Card, EquideosLink, ErrorText, P, Screen, SectionLabel, Title } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { colors, fonts, space } from "../../lib/theme";

export default function Profil() {
  const { state, signOut, refresh } = useAuth();
  if (state.status !== "signedIn") return null;
  const { me } = state;
  return <ProfilConnecte me={me} signOut={signOut} refresh={refresh} />;
}

function ProfilConnecte({ me, signOut, refresh }: { me: Me; signOut: () => Promise<void>; refresh: () => Promise<void> }) {
  const pub = useQuery({ queryKey: ["member", me.pseudo], queryFn: () => api<PublicProfile>(`/v1/members/${encodeURIComponent(me.pseudo)}`) });
  const activities = me.activities ?? [];
  const save = useMutation({
    mutationFn: (next: string[]) => api("/v1/me/profile", { method: "PATCH", body: { activities: next } }),
    onSuccess: () => refresh(),
  });
  const savePro = useMutation({
    mutationFn: (professional: boolean) => api("/v1/me/profile", { method: "PATCH", body: { professional } }),
    onSuccess: () => refresh(),
  });
  const [exporting, setExporting] = useState(false);
  const exportData = async () => {
    setExporting(true);
    try {
      const data = await api<unknown>("/v1/me/export");
      const json = JSON.stringify(data, null, 2);
      if (Platform.OS === "web") {
        const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = "mes-donnees-equideos-connect.json";
        a.click();
        URL.revokeObjectURL(url);
      } else await Share.share({ title: "Mes données Équidéos Connect", message: json });
    } finally {
      setExporting(false);
    }
  };
  const toggle = (a: ProfileActivity) => save.mutate(activities.includes(a) ? activities.filter((x) => x !== a) : [...activities, a]);
  return (
    <Screen>
      <Title>{me.pseudo}</Title>
      <Card>
        <P>Code postal : {me.postalCode}</P>
        <P>Rayon de recherche : {me.radiusKm} km</P>
        <P small muted>Compte validé</P>
      </Card>
      <Card>
        <SectionLabel>Ma structure</SectionLabel>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {PROFILE_ACTIVITIES.map((a) => {
            const on = activities.includes(a);
            return (
              <Pressable
                key={a}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                onPress={() => toggle(a)}
                style={{ minHeight: 36, paddingHorizontal: space(1.5), justifyContent: "center", borderRadius: 18, borderWidth: 1, borderColor: on ? colors.orange : colors.border, backgroundColor: on ? colors.orangeSoft : colors.card }}
              >
                <Text style={{ color: on ? colors.orangeText : colors.ink, fontWeight: on ? "700" : "400", fontSize: fonts.small }}>
                  {on ? "✓ " : ""}
                  {PROFILE_ACTIVITY_LABELS[a]}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <P small muted>Avec « Élevage », vous recevez les alertes « Poulain orphelin » à 200 km, même la nuit. Réglable dans Mes notifications.</P>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}>
          <Switch value={!!me.professional} onValueChange={(v) => savePro.mutate(v)} accessibilityLabel="J'agis pour mon activité professionnelle" trackColor={{ true: colors.orange }} />
          <Text style={{ flex: 1, color: colors.ink }}>J'agis pour mon activité professionnelle</Text>
        </View>
        <P small muted>Les autres membres voient alors la mention « Professionnel » sur votre profil et vos annonces.</P>
        {save.error ? <ErrorText>{save.error instanceof ApiError ? save.error.message : "Enregistrement impossible."}</ErrorText> : null}
      </Card>
      {pub.data ? (
        <>
          <SectionLabel>Ce que voient les autres membres (12 mois)</SectionLabel>
          <TrustCountersView c={pub.data.counters} />
          <Button kind="link" label="Voir mon profil public" onPress={() => router.push(`/membre/${encodeURIComponent(me.pseudo)}`)} />
        </>
      ) : null}
      <Button kind="secondary" label="Mes notifications" onPress={() => router.push("/notifications")} />
      <Card>
        <SectionLabel>Mes données et conditions</SectionLabel>
        <Button kind="link" label="Conditions générales d'utilisation" onPress={() => router.push("/legal/cgu")} />
        <Button kind="link" label="Politique de confidentialité" onPress={() => router.push("/legal/privacy")} />
        <Button kind="link" label="Décisions me concernant" onPress={() => router.push("/decisions")} />
        <Button kind="link" label="Télécharger mes données" busy={exporting} onPress={() => void exportData()} />
        <Button kind="link" label="Fermer mon compte" onPress={() => router.push("/compte/fermer")} />
      </Card>
      <EquideosLink />
      <P small muted>Service client : {CRC_PHONE}</P>
      <Button kind="danger" label="Se déconnecter" onPress={() => void signOut()} />
      <P small muted>
        Pictos : Phosphor Icons (licence MIT). Tête de cheval : Delapouite, game-icons.net (CC BY 3.0).
      </P>
    </Screen>
  );
}
