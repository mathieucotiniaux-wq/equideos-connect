import { Stack, router } from "expo-router";
import { CRC_PHONE } from "@equideos/shared";
import { Button, Card, P, Screen, Title } from "../../components/ui";
import { useAuth } from "../../lib/auth";

export default function Attente() {
  const { state, refresh, signOut } = useAuth();
  if (state.status === "signedIn" && state.me.status === "suspended")
    return (
      <Screen>
        <Stack.Screen options={{ title: "Compte suspendu" }} />
        <Title>Votre compte est suspendu</Title>
        <Card>
          <P>Le service client a suspendu votre compte et vous a envoyé le motif par e-mail. Vous pouvez le relire et contester la décision pendant 6 mois.</P>
        </Card>
        <Button label="Voir la décision et la contester" onPress={() => router.push("/decisions")} />
        <P small muted>Une question ? Le service client répond au {CRC_PHONE}.</P>
        <Button label="Vérifier à nouveau" kind="secondary" onPress={() => void refresh()} />
        <Button label="Se déconnecter" kind="link" onPress={() => void signOut()} />
      </Screen>
    );
  return (
    <Screen>
      <Stack.Screen options={{ title: "Compte en validation" }} />
      <Title>Votre compte est en cours de validation</Title>
      <Card>
        <P>Le service client d'Équidéos vérifie chaque inscription. Vous recevrez une notification dès que votre compte sera validé.</P>
        <P muted>En attendant : complétez votre profil, choisissez vos notifications, invitez un ami propriétaire de chevaux.</P>
      </Card>
      <P small muted>Une question ? Le service client répond au {CRC_PHONE}.</P>
      <Button label="Vérifier à nouveau" kind="secondary" onPress={() => void refresh()} />
      <Button label="Se déconnecter" kind="link" onPress={() => void signOut()} />
    </Screen>
  );
}
