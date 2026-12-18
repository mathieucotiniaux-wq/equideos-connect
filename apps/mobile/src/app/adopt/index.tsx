import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import type { FoalKind } from "@equideos/shared";
import { FoalCard } from "../../components/foal-card";
import { Button, Card, ErrorState, Loading, P, Screen } from "../../components/ui";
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
      <Card accent={colors.teal}>
        <P>
          Un poulain orphelin, une poulinière qui a perdu le sien : l'app met en relation leurs propriétaires en quelques heures pour que le poulain soit élevé sous la mère. Le prêt se règle
          ensuite entre vous.
        </P>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Button color={colors.teal} label="Poulain orphelin" onPress={() => router.push("/adopt/nouvelle?kind=orphan")} />
          <Button color={colors.teal} label="Poulinière à prêter" onPress={() => router.push("/adopt/nouvelle?kind=mare")} />
        </View>
      </Card>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        <Button
          color={colors.teal}
          kind={scope === "nearby" ? "primary" : "secondary"}
          label={`Près de moi${scope === "nearby" && q.data ? ` · ${q.data.items.length}` : ""}`}
          onPress={() => setScope("nearby")}
        />
        <Button color={colors.teal} kind={scope === "mine" ? "primary" : "secondary"} label="Les miennes" onPress={() => setScope("mine")} />
      </View>
      {scope === "nearby" ? (
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {([null, "orphan", "mare"] as const).map((k) => (
            <Button
              key={k ?? "all"}
              kind={kind === k ? "secondary" : "link"}
              color={colors.teal}
              label={k === null ? "Tout" : k === "orphan" ? "Poulains orphelins" : "Poulinières"}
              onPress={() => setKind(k)}
            />
          ))}
        </View>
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
