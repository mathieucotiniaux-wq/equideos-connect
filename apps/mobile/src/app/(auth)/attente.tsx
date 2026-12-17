import { Stack } from "expo-router";
import { CRC_PHONE } from "@equideos/shared";
import { Button, Card, P, Screen, Title } from "../../components/ui";
import { useAuth } from "../../lib/auth";

export default function Attente() {
  const { refresh, signOut } = useAuth();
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
