import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import type { HelpKind } from "@equideos/shared";
import { HelpCard } from "../../components/help-card";
import { Button, Card, ErrorState, Loading, P, Screen } from "../../components/ui";
import { api } from "../../lib/api";
import { colors } from "../../lib/theme";
import type { HelpSummary } from "../../lib/types";

/** Se dépanner : annonces près de moi (demandes et offres), et les miennes. */
export default function Depanner() {
  const [scope, setScope] = useState<"nearby" | "mine">("nearby");
  const [kind, setKind] = useState<HelpKind | null>(null);
  const qs = scope === "mine" ? "scope=mine" : `scope=nearby${kind ? `&kind=${kind}` : ""}`;
  const q = useQuery({ queryKey: ["help", scope, kind], queryFn: () => api<{ items: HelpSummary[] }>(`/v1/help?${qs}`) });
  return (
    <Screen>
      <Card accent={colors.blue}>
        <P>Un sac d'aliment qui manque, une balle de foin en trop : demandez ou proposez un consommable entre voisins. L'app met en relation, la contrepartie se convient entre vous.</P>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Button color={colors.blue} label="Je cherche" onPress={() => router.push("/depanner/nouvelle?kind=request")} />
          <Button color={colors.blue} label="Je propose" onPress={() => router.push("/depanner/nouvelle?kind=offer")} />
        </View>
      </Card>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        <Button color={colors.blue} kind={scope === "nearby" ? "primary" : "secondary"} label={`Près de moi${scope === "nearby" && q.data ? ` · ${q.data.items.length}` : ""}`} onPress={() => setScope("nearby")} />
        <Button color={colors.blue} kind={scope === "mine" ? "primary" : "secondary"} label="Les miennes" onPress={() => setScope("mine")} />
      </View>
      {scope === "nearby" ? (
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {([null, "request", "offer"] as const).map((k) => (
            <Button key={k ?? "all"} kind={kind === k ? "secondary" : "link"} color={colors.blue} label={k === null ? "Tout" : k === "request" ? "Demandes" : "Offres"} onPress={() => setKind(k)} />
          ))}
        </View>
      ) : null}
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}
      {q.data && q.data.items.length === 0 ? (
        <Card>
          <P>{scope === "nearby" ? "Aucune annonce ouverte près de chez vous." : "Aucune annonce pour l'instant."}</P>
        </Card>
      ) : null}
      {q.data?.items.map((h) => <HelpCard key={h.id} help={h} />)}
    </Screen>
  );
}
