import { Card, P, Screen, Title } from "../../components/ui";

export default function Messages() {
  return (
    <Screen>
      <Title>Messages</Title>
      <Card>
        <P>La messagerie arrive à l'étape suivante : une conversation de groupe par commande, ouverte à tous les participants.</P>
        <P muted small>L'adresse et les codes d'accès se partageront ici, jamais dans une annonce.</P>
      </Card>
    </Screen>
  );
}
