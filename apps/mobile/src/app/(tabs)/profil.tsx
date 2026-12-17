import { CRC_PHONE } from "@equideos/shared";
import { router } from "expo-router";
import { Button, Card, EquideosLink, P, Screen, Title } from "../../components/ui";
import { useAuth } from "../../lib/auth";

export default function Profil() {
  const { state, signOut } = useAuth();
  if (state.status !== "signedIn") return null;
  const { me } = state;
  return (
    <Screen>
      <Title>{me.pseudo}</Title>
      <Card>
        <P>Code postal : {me.postalCode}</P>
        <P>Rayon de recherche : {me.radiusKm} km</P>
        <P small muted>Compte validé</P>
      </Card>
      <Button kind="secondary" label="Mes notifications" onPress={() => router.push("/notifications")} />
      <EquideosLink />
      <P small muted>Service client : {CRC_PHONE}</P>
      <Button kind="danger" label="Se déconnecter" onPress={() => void signOut()} />
    </Screen>
  );
}
