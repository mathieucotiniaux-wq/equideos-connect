import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import type { FoalKind } from "@equideos/shared";
import { FoalCard } from "../../components/foal-card";
import { ServiceHero } from "../../components/brand";
import { Button, Card, ErrorState, FilterChips, Loading, P, Screen, Segmented } from "../../components/ui";
import { api } from "../../lib/api";
import { colors } from "../../lib/theme";
import type { FoalSummary } from "../../lib/types";

/** Adopt my foal : annonces près de moi (rayon des alertes, 200 km par défaut), et les miennes. */
export default function Adopt() {
  const [scope, setScope] = useState<"nearby" | "mine">("nearby");
  const [kind, setKind] = useState<FoalKind | null>(null);
  const qs = scope === "mine" ? "scope=mine" : `scope=nearby${kind ? `&kind=${kind}` : ""}`;
  const q = useQuery({ queryKey: ["foals", scope, kind], queryFn: () => api<{ items: FoalSummary[] }>(`/v1/foals?${qs}`) });
  return (
    <Screen>
      <ServiceHero
        service="foals"
        text="Un poulain orphelin, une poulinière qui a perdu le sien : l'app met en relation leurs propriétaires en quelques heures pour que le poulain soit élevé sous la mère. Le prêt se règle ensuite entre vous."
      >
        <Button icon="Plus" color={colors.teal} label="Poulain orphelin" onPress={() => router.push("/adopt/nouvelle?kind=orphan")} />
        <Button icon="Plus" color={colors.teal} label="Poulinière à prêter" onPress={() => router.push("/adopt/nouvelle?kind=mare")} />
      </ServiceHero>
      <Segmented
        color={colors.teal}
        value={scope}
        onChange={setScope}
        options={[
          { value: "nearby", label: `Près de moi${scope === "nearby" && q.data ? ` · ${q.data.items.length}` : ""}` },
          { value: "mine", label: "Les miennes" },
        ]}
      />
      {scope === "nearby" ? (
        <FilterChips
          color={colors.teal}
          value={kind ?? "all"}
          onChange={(v) => setKind(v === "all" ? null : v)}
          options={[
            { value: "all", label: "Tout" },
            { value: "orphan", label: "Poulains orphelins" },
            { value: "mare", label: "Poulinières" },
          ]}
        />
      ) : null}
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}
      {q.data && q.data.items.length === 0 ? (
        <Card>
          <P>{scope === "nearby" ? "Aucune annonce à moins de 200 km. Vous serez alerté si un poulain orphelin est signalé près de chez vous." : "Aucune annonce pour l'instant."}</P>
        </Card>
      ) : null}
      {q.data?.items.map((f) => <FoalCard key={f.id} foal={f} />)}
    </Screen>
  );
}
