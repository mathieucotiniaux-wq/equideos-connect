import { router } from "expo-router";
import { Pressable, View } from "react-native";
import { endOfParisDay, formatEuros, formatShortFr } from "@equideos/shared";
import { font } from "../lib/theme";
import type { OrderSummary } from "../lib/types";
import { Card, FrancoBar, P, StatusBadge } from "./ui";

export function OrderCard({ order: o }: { order: OrderSummary }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Commande ${o.ecCode} à ${o.commune}`} onPress={() => router.push(`/commander/${o.id}`)}>
      <Card>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <P style={[font("Rubik", 600), { fontSize: 17 }]}>{o.commune}</P>
          <StatusBadge status={o.status} />
        </View>
        <FrancoBar totals={o.totals} thresholdCents={o.thresholdCents} />
        <P small muted>
          {o.ecCode}
          {o.distanceKm !== null ? ` · ${o.distanceKm} km` : ""} · {o.participantCount} participant{o.participantCount > 1 ? "s" : ""} · jusqu'au {formatShortFr(endOfParisDay(o.deadline))}
        </P>
        {o.me ? <P small>Vous participez{o.me.isInitiator ? " (initiateur)" : ""}</P> : null}
        {o.status === "draft" ? <P small muted>Brouillon, visible de vous seul · seuil {formatEuros(o.thresholdCents)} HT</P> : null}
      </Card>
    </Pressable>
  );
}
