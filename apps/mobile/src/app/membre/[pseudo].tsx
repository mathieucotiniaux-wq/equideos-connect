import { useQuery } from "@tanstack/react-query";
import { Stack, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { ReviewList } from "../../components/review-list";
import { TrustCountersView } from "../../components/trust-counters";
import { Card, ErrorState, Loading, P, Screen, SectionLabel, Title } from "../../components/ui";
import { api } from "../../lib/api";
import { space } from "../../lib/theme";
import type { PublicProfile } from "../../lib/types";

const month = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" });

/** Profil public : pseudo, commune, ancienneté, compteurs sur 12 mois, avis sur 36 mois. Jamais le nom ni le téléphone. */
export default function Membre() {
  const { pseudo } = useLocalSearchParams<{ pseudo: string }>();
  const q = useQuery({ queryKey: ["member", pseudo], queryFn: () => api<PublicProfile>(`/v1/members/${encodeURIComponent(pseudo)}`) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data)
    return (
      <View style={{ padding: space(2) }}>
        <ErrorState message={(q.error as Error)?.message ?? "Profil indisponible."} onRetry={() => void q.refetch()} />
      </View>
    );
  const p = q.data;
  return (
    <Screen>
      <Stack.Screen options={{ title: p.pseudo }} />
      <Title>{p.pseudo}</Title>
      <P muted>
        {p.commune} · membre depuis {month.format(new Date(`${p.memberSince}-01T12:00:00Z`))}
      </P>
      {p.professional ? <P small>Professionnel : ce membre agit pour son activité (élevage, pension…).</P> : null}
      {p.bio ? (
        <Card>
          <P>{p.bio}</P>
        </Card>
      ) : null}
      <SectionLabel>Sur les 12 derniers mois</SectionLabel>
      <TrustCountersView c={p.counters} />
      <P small muted>
        Des faits, pas une note : l'app ne classe pas ses membres. Une annulation justifiée (urgence vétérinaire…) peut être retirée par le service client.
      </P>
      <SectionLabel>Avis {p.reviews.length ? `(${p.reviews.length})` : ""}</SectionLabel>
      <ReviewList reviews={p.reviews} pseudo={p.pseudo} />
      <P small muted>
        Seuls les membres qui ont réalisé un échange ensemble peuvent se laisser un avis. Les avis restent 36 mois.
      </P>
    </Screen>
  );
}
