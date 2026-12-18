import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { Share, View } from "react-native";
import { Button, Card, EquideosLink, Loading, P, Screen, SectionLabel, Title } from "../../components/ui";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { colors } from "../../lib/theme";
import type { FoalSummary, HelpSummary, OrderSummary, PendingReview, RelaySummary, TodoItem } from "../../lib/types";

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
  const reviews = useQuery({ queryKey: ["reviews-pending"], queryFn: () => api<{ items: PendingReview[] }>("/v1/reviews/pending") });
  const reviewCount = reviews.data?.items.length ?? 0;
  const todo = useQuery({ queryKey: ["todo"], queryFn: () => api<{ items: TodoItem[] }>("/v1/me/todo") });
  const nearby = useQuery({ queryKey: ["group-orders", "nearby"], queryFn: () => api<{ items: OrderSummary[] }>("/v1/group-orders?scope=nearby") });
  const relaysNearby = useQuery({ queryKey: ["relays", "nearby"], queryFn: () => api<{ items: RelaySummary[] }>("/v1/relays?scope=nearby") });
  const myRelays = useQuery({ queryKey: ["relays", "mine"], queryFn: () => api<{ items: RelaySummary[] }>("/v1/relays?scope=mine") });
  // À faire côté relais : confirmer quand on est retenu ; choisir parmi les réponses reçues.
  const relayTodo = (myRelays.data?.items ?? []).flatMap((r) =>
    r.me?.response === "selected" && r.status === "selected"
      ? [{ id: r.id, label: `Confirmez votre relais · ${r.commune}` }]
      : r.me?.isInitiator && r.status === "responses_received"
        ? [{ id: r.id, label: `Des réponses à votre demande de relais · ${r.commune}` }]
        : [],
  );
  const helpsNearby = useQuery({ queryKey: ["help", "nearby", null], queryFn: () => api<{ items: HelpSummary[] }>("/v1/help?scope=nearby") });
  const myHelps = useQuery({ queryKey: ["help", "mine", null], queryFn: () => api<{ items: HelpSummary[] }>("/v1/help?scope=mine") });
  // À faire côté dépannage : des réponses à mon annonce ouverte sans réponse retenue.
  const helpTodo = (myHelps.data?.items ?? []).flatMap((h) =>
    h.me?.isInitiator && h.status === "open" && (h.responseCount ?? 0) > 0 && !h.exchangeInProgress
      ? [{ id: h.id, label: `Des réponses à votre annonce · ${h.product}` }]
      : h.me?.response === "retained" && h.status === "open"
        ? [{ id: h.id, label: `Votre réponse est retenue · ${h.product}` }]
        : [],
  );
  const foalsNearby = useQuery({ queryKey: ["foals", "nearby", null], queryFn: () => api<{ items: FoalSummary[] }>("/v1/foals?scope=nearby") });
  const myFoals = useQuery({ queryKey: ["foals", "mine", null], queryFn: () => api<{ items: FoalSummary[] }>("/v1/foals?scope=mine") });
  // À faire côté Adopt my foal : une mise en relation à accepter ; des réponses à mon annonce sans proposition.
  const foalTodo = (myFoals.data?.items ?? []).flatMap((f) =>
    f.me?.response === "proposed" && f.status === "open"
      ? [{ id: f.id, label: `Mise en relation proposée · ${f.commune}` }]
      : f.me?.isInitiator && f.status === "open" && (f.responseCount ?? 0) > 0 && !f.hasProposal
        ? [{ id: f.id, label: `Des réponses à votre annonce Adopt my foal` }]
        : [],
  );
  const pseudo = state.status === "signedIn" ? state.me.pseudo : "";

  return (
    <Screen>
      <Title>Bonjour {pseudo}</Title>
      {todo.isLoading ? <Loading /> : null}
      {todo.data?.items.length || relayTodo.length || helpTodo.length || foalTodo.length || reviewCount ? (
        <Card accent={colors.orange}>
          <SectionLabel>À faire</SectionLabel>
          {todo.data?.items.map((t) => (
            <Button key={`${t.kind}-${t.orderId}`} kind="link" label={`${TODO_LABELS[t.kind]} · ${t.ecCode}`} onPress={() => router.push(`/commander/${t.orderId}`)} />
          ))}
          {relayTodo.map((t) => (
            <Button key={`relay-${t.id}`} kind="link" color={colors.green} label={t.label} onPress={() => router.push(`/relais/${t.id}`)} />
          ))}
          {helpTodo.map((t) => (
            <Button key={`help-${t.id}`} kind="link" color={colors.blue} label={t.label} onPress={() => router.push(`/depanner/${t.id}`)} />
          ))}
          {foalTodo.map((t) => (
            <Button key={`foal-${t.id}`} kind="link" color={colors.teal} label={t.label} onPress={() => router.push(`/adopt/${t.id}`)} />
          ))}
          {reviewCount ? (
            <Button kind="link" label={reviewCount > 1 ? `${reviewCount} avis à laisser` : `Un avis à laisser à ${reviews.data!.items[0]!.subject.pseudo}`} onPress={() => router.push("/avis")} />
          ) : null}
        </Card>
      ) : null}

      <ServiceCard color={colors.orange} title="Commander ensemble" text="Groupez vos commandes Équidéos pour atteindre le franco." count={nearby.data ? `${nearby.data.items.length} près de vous` : ""} action="Voir" onPress={() => router.push("/commander")} />
      <ServiceCard
        color={colors.green}
        title="Trouver un relais"
        text="Quelqu'un pour passer voir vos chevaux."
        count={relaysNearby.data ? `${relaysNearby.data.items.length} demande${relaysNearby.data.items.length > 1 ? "s" : ""} près de vous` : ""}
        action="Voir"
        onPress={() => router.push("/relais")}
      />
      <ServiceCard
        color={colors.blue}
        title="Se dépanner"
        text="Offrez ou demandez un consommable entre voisins."
        count={helpsNearby.data ? `${helpsNearby.data.items.length} annonce${helpsNearby.data.items.length > 1 ? "s" : ""} près de vous` : ""}
        action="Voir"
        onPress={() => router.push("/depanner")}
      />
      <ServiceCard
        color={colors.teal}
        title="Adopt my foal"
        text="Une poulinière prêtée pour élever un poulain orphelin sous la mère."
        count={foalsNearby.data ? `${foalsNearby.data.items.length} annonce${foalsNearby.data.items.length > 1 ? "s" : ""} à moins de 200 km` : ""}
        action="Voir"
        onPress={() => router.push("/adopt")}
      />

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
        {action && onPress ? <Button kind="secondary" color={color === colors.orange ? undefined : color} label={action} onPress={onPress} /> : null}
      </View>
    </Card>
  );
}
