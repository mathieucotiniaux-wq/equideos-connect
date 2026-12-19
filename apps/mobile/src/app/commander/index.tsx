import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { CRC_PHONE } from "@equideos/shared";
import { OrderCard } from "../../components/order-card";
import { ServiceHero } from "../../components/brand";
import { Button, Card, ErrorState, Loading, P, Screen, Segmented } from "../../components/ui";
import { api } from "../../lib/api";
import { colors } from "../../lib/theme";
import type { OrderSummary } from "../../lib/types";

/** « Commandes près de moi » : onglets Ouvertes et Les miennes. */
export default function CommandesPresDeMoi() {
  const [scope, setScope] = useState<"nearby" | "mine">("nearby");
  const q = useQuery({ queryKey: ["group-orders", scope], queryFn: () => api<{ items: OrderSummary[] }>(`/v1/group-orders?scope=${scope}`) });
  return (
    <Screen>
      <ServiceHero service="orders" text={`Chacun commande et règle de son côté, sur equideos.fr ou au ${CRC_PHONE}. L'app regroupe les intentions pour une livraison en un point.`}>
        <Button icon="Plus" label="Créer une commande" onPress={() => router.push("/commander/nouvelle")} />
      </ServiceHero>
      <Segmented
        color={colors.orange}
        value={scope}
        onChange={setScope}
        options={[
          { value: "nearby", label: `Ouvertes${scope === "nearby" && q.data ? ` · ${q.data.items.length}` : ""}` },
          { value: "mine", label: "Les miennes" },
        ]}
      />
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}
      {q.data && q.data.items.length === 0 ? (
        <Card>
          <P>Aucune commande {scope === "nearby" ? "ouverte près de chez vous" : "pour l'instant"}.</P>
          <Button kind="secondary" label="Lancer la première" onPress={() => router.push("/commander/nouvelle")} />
        </Card>
      ) : null}
      {q.data?.items.map((o) => <OrderCard key={o.id} order={o} />)}
    </Screen>
  );
}
