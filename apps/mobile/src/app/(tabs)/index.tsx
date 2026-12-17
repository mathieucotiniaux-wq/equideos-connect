import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { Share, View } from "react-native";
import { Button, Card, EquideosLink, Loading, P, Screen, SectionLabel, Title } from "../../components/ui";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { colors } from "../../lib/theme";
import type { OrderSummary, TodoItem } from "../../lib/types";

const TODO_LABELS: Record<TodoItem["kind"], string> = {
  declare_placed: "Passez votre commande puis déclarez-la",
  declare_paid: "Déclarez votre commande réglée",
  vote_extension: "Répondez à la demande de report",
  answer_role: "Une proposition de rôle vous attend",
  declare_delivered: "Déclarez la livraison effectuée",
};

/** Accueil : bloc « À faire », puis les quatre services présentés à égalité. */
export default function Accueil() {
  const { state } = useAuth();
  const todo = useQuery({ queryKey: ["todo"], queryFn: () => api<{ items: TodoItem[] }>("/v1/me/todo") });
  const nearby = useQuery({ queryKey: ["group-orders", "nearby"], queryFn: () => api<{ items: OrderSummary[] }>("/v1/group-orders?scope=nearby") });
  const pseudo = state.status === "signedIn" ? state.me.pseudo : "";

  return (
    <Screen>
      <Title>Bonjour {pseudo}</Title>
      {todo.isLoading ? <Loading /> : null}
      {todo.data?.items.length ? (
        <Card accent={colors.orange}>
          <SectionLabel>À faire</SectionLabel>
          {todo.data.items.map((t) => (
            <Button key={`${t.kind}-${t.orderId}`} kind="link" label={`${TODO_LABELS[t.kind]} · ${t.ecCode}`} onPress={() => router.push(`/commander/${t.orderId}`)} />
          ))}
        </Card>
      ) : null}

      <ServiceCard color={colors.orange} title="Commander ensemble" text="Groupez vos commandes Équidéos pour atteindre le franco." count={nearby.data ? `${nearby.data.items.length} près de vous` : ""} action="Voir" onPress={() => router.push("/commander")} />
      <ServiceCard color={colors.green} title="Trouver un relais" text="Quelqu'un pour passer voir vos chevaux." count="Bientôt disponible" />
      <ServiceCard color={colors.blue} title="Se dépanner" text="Offrez ou demandez un consommable entre voisins." count="Bientôt disponible" />
      <ServiceCard color={colors.teal} title="Adopt my foal" text="Une poulinière prêtée jusqu'au sevrage pour un poulain orphelin." count="Bientôt disponible" />

      <View style={{ gap: 8 }}>
        <EquideosLink />
        <Button kind="link" label="Partager l'app à un ami" onPress={() => void Share.share({ message: "Rejoins-moi sur Équidéos Connect, l'entraide entre propriétaires de chevaux." })} />
      </View>
    </Screen>
  );
}

function ServiceCard({ color, title, text, count, action, onPress }: { color: string; title: string; text: string; count: string; action?: string; onPress?: () => void }) {
  return (
    <Card accent={color}>
      <P style={{ fontWeight: "700", fontSize: 18 }}>{title}</P>
      <P muted>{text}</P>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <P small>{count}</P>
        {action && onPress ? <Button kind="secondary" label={action} onPress={onPress} /> : null}
      </View>
    </Card>
  );
}
