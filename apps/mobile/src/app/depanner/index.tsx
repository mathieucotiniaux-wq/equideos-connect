import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import type { HelpKind } from "@equideos/shared";
import { HelpCard } from "../../components/help-card";
import { ServiceHero } from "../../components/brand";
import { Button, Card, ErrorState, FilterChips, Loading, P, Screen, Segmented } from "../../components/ui";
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
      <ServiceHero service="help" text="Un sac d'aliment qui manque, une balle de foin en trop : demandez ou proposez un consommable entre voisins. L'app met en relation, la contrepartie se convient entre vous.">
        <Button icon="MagnifyingGlass" color={colors.blue} label="Je cherche" onPress={() => router.push("/depanner/nouvelle?kind=request")} />
        <Button icon="Plus" color={colors.blue} label="Je propose" onPress={() => router.push("/depanner/nouvelle?kind=offer")} />
      </ServiceHero>
      <Segmented
        color={colors.blue}
        value={scope}
        onChange={setScope}
        options={[
          { value: "nearby", label: `Près de moi${scope === "nearby" && q.data ? ` · ${q.data.items.length}` : ""}` },
          { value: "mine", label: "Les miennes" },
        ]}
      />
      {scope === "nearby" ? (
        <FilterChips
          color={colors.blue}
          value={kind ?? "all"}
          onChange={(v) => setKind(v === "all" ? null : v)}
          options={[
            { value: "all", label: "Tout" },
            { value: "request", label: "Demandes" },
            { value: "offer", label: "Offres" },
          ]}
        />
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
