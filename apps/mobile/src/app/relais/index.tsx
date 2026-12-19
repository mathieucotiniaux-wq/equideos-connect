import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { RelayCard } from "../../components/relay-card";
import { ServiceHero } from "../../components/brand";
import { Button, Card, ErrorState, Loading, P, Screen, Segmented } from "../../components/ui";
import { api } from "../../lib/api";
import { colors } from "../../lib/theme";
import type { RelaySummary } from "../../lib/types";

/** Trouver un relais : demandes près de moi, et les miennes (demandées ou auxquelles j'ai répondu). */
export default function Relais() {
  const [scope, setScope] = useState<"nearby" | "mine">("nearby");
  const q = useQuery({ queryKey: ["relays", scope], queryFn: () => api<{ items: RelaySummary[] }>(`/v1/relays?scope=${scope}`) });
  return (
    <Screen>
      <ServiceHero service="relays" text="Quelqu'un de confiance pour passer voir vos chevaux pendant une absence. Entraide entre membres : l'app ne propose ni rémunération ni contrepartie.">
        <Button icon="Plus" color={colors.green} label="Demander un relais" onPress={() => router.push("/relais/nouvelle")} />
      </ServiceHero>
      <Segmented
        color={colors.green}
        value={scope}
        onChange={setScope}
        options={[
          { value: "nearby", label: `Près de moi${scope === "nearby" && q.data ? ` · ${q.data.items.length}` : ""}` },
          { value: "mine", label: "Les miennes" },
        ]}
      />
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}
      {q.data && q.data.items.length === 0 ? (
        <Card>
          <P>{scope === "nearby" ? "Aucune demande de relais ouverte près de chez vous." : "Aucune demande pour l'instant."}</P>
        </Card>
      ) : null}
      {q.data?.items.map((r) => <RelayCard key={r.id} relay={r} />)}
    </Screen>
  );
}
