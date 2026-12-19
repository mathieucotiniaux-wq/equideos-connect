import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Pressable, View } from "react-native";
import { ServiceIcon } from "../../components/brand";
import { Icon } from "../../components/icon";
import { Text } from "../../components/text";
import { Button, Loading, P, Screen, Title } from "../../components/ui";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { BASELINE, colors, font, hexA, radius, services, shadow, type ServiceKey } from "../../lib/theme";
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
  const me = state.status === "signedIn" ? state.me : null;

  const todoRows = [
    ...(todo.data?.items ?? []).map((t) => ({ key: `${t.kind}-${t.orderId}`, color: colors.orange, label: TODO_LABELS[t.kind], sub: `Commande groupée ${t.ecCode}`, go: `/commander/${t.orderId}` })),
    ...relayTodo.map((t) => ({ key: `relay-${t.id}`, color: colors.green, label: t.label, sub: "Trouver un relais", go: `/relais/${t.id}` })),
    ...helpTodo.map((t) => ({ key: `help-${t.id}`, color: colors.blue, label: t.label, sub: "Se dépanner", go: `/depanner/${t.id}` })),
    ...foalTodo.map((t) => ({ key: `foal-${t.id}`, color: colors.teal, label: t.label, sub: "Adopt my foal", go: `/adopt/${t.id}` })),
    ...(reviewCount
      ? [{ key: "reviews", color: colors.ink, label: reviewCount > 1 ? `${reviewCount} avis à laisser` : `Un avis à laisser à ${reviews.data!.items[0]!.subject.pseudo}`, sub: "Après un échange abouti", go: "/avis" }]
      : []),
  ];

  return (
    <Screen>
      <LinearGradient pointerEvents="none" colors={[hexA(colors.orange, 0.14), hexA(colors.orange, 0)]} style={{ position: "absolute", left: -40, right: -40, top: -16, height: 220 }} />
      <View style={{ gap: 4 }}>
        <P small muted>
          {me ? `Autour de ${me.postalCode} · ${me.radiusKm} km` : ""}
        </P>
        <Title>Bonjour {me?.pseudo ?? ""}</Title>
        <Text style={{ fontSize: 15, color: colors.muted }}>{BASELINE}</Text>
      </View>
      {todo.isLoading ? <Loading /> : null}
      {todoRows.length ? (
        <View style={[{ backgroundColor: colors.orangeSoft, borderColor: hexA(colors.orange, 0.3), borderWidth: 1, borderRadius: radius.card, paddingHorizontal: 16, paddingVertical: 10 }, shadow.card]}>
          <Text style={[font("Nunito", 800), { fontSize: 12, letterSpacing: 0.8, color: colors.orangeText, textTransform: "uppercase", marginBottom: 2 }]}>À faire · {todoRows.length}</Text>
          {todoRows.map((r, i) => (
            <Pressable
              key={r.key}
              accessibilityRole="link"
              onPress={() => router.push(r.go)}
              style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54, borderTopWidth: i ? 1 : 0, borderTopColor: hexA(colors.orange, 0.2) }, pressed && { opacity: 0.7 }]}
            >
              <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: r.color }} />
              <View style={{ flex: 1 }}>
                <Text style={[font("Nunito", 800), { fontSize: 14, color: colors.ink }]}>{r.label}</Text>
                <Text style={{ fontSize: 13, color: colors.muted }}>{r.sub}</Text>
              </View>
              <Icon name="CaretRight" size={18} color={colors.muted} />
            </Pressable>
          ))}
        </View>
      ) : null}

      <ServiceCard service="orders" text="Groupez vos commandes Équidéos pour atteindre le franco." count={nearby.data ? `${nearby.data.items.length} près de vous` : ""} list="/commander" action="Créer" create="/commander/nouvelle" />
      <ServiceCard service="relays" text="Quelqu'un pour passer voir vos chevaux." count={relaysNearby.data ? `${relaysNearby.data.items.length} près de vous` : ""} list="/relais" action="Demander" create="/relais/nouvelle" />
      <ServiceCard service="help" text="Offrez ou demandez un consommable entre voisins." count={helpsNearby.data ? `${helpsNearby.data.items.length} près de vous` : ""} list="/depanner" action="Publier" create="/depanner/nouvelle?kind=request" />
      <ServiceCard
        service="foals"
        text="Une poulinière prêtée jusqu'au sevrage pour un poulain orphelin."
        count={foalsNearby.data ? `${foalsNearby.data.items.length} à moins de 200 km` : ""}
        list="/adopt"
        action="Publier"
        create="/adopt/nouvelle?kind=orphan"
      />
    </Screen>
  );
}

/** Carte d'un service : pastille, nom, phrase, nombre d'annonces (vers la liste) et bouton de création. */
function ServiceCard({ service, text, count, list, action, create }: { service: ServiceKey; text: string; count: string; list: string; action: string; create: string }) {
  const s = services[service];
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${s.label}. ${text} ${count}`}
      onPress={() => router.push(list)}
      style={({ pressed }) => [{ backgroundColor: colors.card, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 12 }, shadow.card, pressed && { transform: [{ scale: 0.99 }] }]}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <ServiceIcon service={service} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[font("Rubik", 600), { fontSize: 18, color: colors.ink, letterSpacing: -0.2 }]}>{s.label}</Text>
          <Text style={{ fontSize: 14, lineHeight: 19, color: colors.muted }}>{text}</Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Text style={[font("Nunito", 800), { fontSize: 14, color: s.text }]}>{count}</Text>
          {count ? <Icon name="CaretRight" size={14} color={s.text} /> : null}
        </View>
        <Button icon="Plus" color={s.color} label={action} onPress={() => router.push(create)} />
      </View>
    </Pressable>
  );
}
