import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { formatEuros } from "@equideos/shared";
import { Button, Card, ErrorState, Loading, P, ParticipationBadge, Screen, StatusBadge, Title } from "../../components/ui";
import { api } from "../../lib/api";
import type { OrderSummary } from "../../lib/types";

export default function Activite() {
  const [tab, setTab] = useState<"current" | "history">("current");
  const q = useQuery({ queryKey: ["activity"], queryFn: () => api<{ current: OrderSummary[]; history: OrderSummary[] }>("/v1/me/activity") });
  const items = q.data?.[tab] ?? [];
  return (
    <Screen>
      <Title>Mon activité</Title>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button kind={tab === "current" ? "primary" : "secondary"} label={`En cours${q.data ? ` · ${q.data.current.length}` : ""}`} onPress={() => setTab("current")} />
        <Button kind={tab === "history" ? "primary" : "secondary"} label="Historique" onPress={() => setTab("history")} />
      </View>
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}
      {q.data && items.length === 0 ? <P muted>Rien pour l'instant.</P> : null}
      {items.map((o) => (
        <Card key={o.id}>
          <P style={{ fontWeight: "700" }}>Commander ensemble · {o.ecCode}</P>
          <P small>
            {o.commune} · {o.me?.isInitiator ? "Initiateur" : "Participant"} · {o.participantCount} participant{o.participantCount > 1 ? "s" : ""}
          </P>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <StatusBadge status={o.status} />
            {o.me ? <ParticipationBadge status={o.me.status} /> : null}
          </View>
          <P small muted>
            Cumul {formatEuros(o.totals.totalCents)} / {formatEuros(o.thresholdCents)} HT
          </P>
          <Button kind="link" label="Ouvrir" onPress={() => router.push(`/commander/${o.id}`)} />
        </Card>
      ))}
    </Screen>
  );
}
