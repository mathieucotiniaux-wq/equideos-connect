import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { Button, Card, ErrorState, Loading, P, Screen, Title } from "../../components/ui";
import { api } from "../../lib/api";
import type { OrderSummary } from "../../lib/types";

/**
 * Carte multi-services. La carte MapLibre (fonds IGN) sera branchée à l'étape suivante ;
 * en attendant, les points visibles sont listés, à l'échelle de la commune.
 */
export default function Carte() {
  const q = useQuery({
    queryKey: ["map"],
    queryFn: () => api<{ items: (OrderSummary & { lat: number; lon: number })[] }>("/v1/map?bbox=-5.2,41.3,9.6,51.1"),
  });
  return (
    <Screen>
      <Title>Autour de moi</Title>
      <P small muted>Positions approximatives, à l'échelle de la commune.</P>
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}
      {q.data?.items.map((o) => (
        <Card key={o.id}>
          <P style={{ fontWeight: "700" }}>Commander ensemble · {o.commune}</P>
          <P small muted>
            {o.ecCode} · {o.participantCount} participant{o.participantCount > 1 ? "s" : ""}
          </P>
          <Button kind="link" label="Voir la commande" onPress={() => router.push(`/commander/${o.id}`)} />
        </Card>
      ))}
    </Screen>
  );
}
