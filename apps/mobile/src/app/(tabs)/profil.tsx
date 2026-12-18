import { CRC_PHONE } from "@equideos/shared";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { TrustCountersView } from "../../components/trust-counters";
import { api } from "../../lib/api";
import type { PublicProfile } from "../../lib/types";
import { Button, Card, EquideosLink, P, Screen, SectionLabel, Title } from "../../components/ui";
import { useAuth } from "../../lib/auth";

export default function Profil() {
  const { state, signOut } = useAuth();
  if (state.status !== "signedIn") return null;
  const { me } = state;
  return <ProfilConnecte me={me} signOut={signOut} />;
}

function ProfilConnecte({ me, signOut }: { me: { pseudo: string; postalCode: string; radiusKm: number }; signOut: () => Promise<void> }) {
  const pub = useQuery({ queryKey: ["member", me.pseudo], queryFn: () => api<PublicProfile>(`/v1/members/${encodeURIComponent(me.pseudo)}`) });
  return (
    <Screen>
      <Title>{me.pseudo}</Title>
      <Card>
        <P>Code postal : {me.postalCode}</P>
        <P>Rayon de recherche : {me.radiusKm} km</P>
        <P small muted>Compte validé</P>
      </Card>
      {pub.data ? (
        <>
          <SectionLabel>Ce que voient les autres membres (12 mois)</SectionLabel>
          <TrustCountersView c={pub.data.counters} />
          <Button kind="link" label="Voir mon profil public" onPress={() => router.push(`/membre/${encodeURIComponent(me.pseudo)}`)} />
        </>
      ) : null}
      <Button kind="secondary" label="Mes notifications" onPress={() => router.push("/notifications")} />
      <EquideosLink />
      <P small muted>Service client : {CRC_PHONE}</P>
      <Button kind="danger" label="Se déconnecter" onPress={() => void signOut()} />
    </Screen>
  );
}
