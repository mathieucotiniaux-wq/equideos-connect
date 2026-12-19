import { router } from "expo-router";
import { Pressable, View } from "react-native";
import { RELAY_RESPONSE_STATUS_LABELS, RELAY_TASK_LABELS } from "@equideos/shared";
import { colors, font } from "../lib/theme";
import { formatDayTime } from "../lib/time";
import type { RelaySummary } from "../lib/types";
import { Card, P, RelayStatusBadge, UrgentBadge } from "./ui";

export function RelayCard({ relay: r }: { relay: RelaySummary }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Demande de relais à ${r.commune}`} onPress={() => router.push(`/relais/${r.id}`)}>
      <Card accent={colors.green}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <P style={[font("Rubik", 600), { fontSize: 17, flex: 1 }]}>{r.commune}</P>
          {r.urgent ? <UrgentBadge /> : null}
          <RelayStatusBadge status={r.status} />
        </View>
        <P>{r.tasks.map((t) => RELAY_TASK_LABELS[t]).join(" · ")}</P>
        <P small muted>
          À partir du {formatDayTime(r.firstSlotAt)} · {r.slotCount} créneau{r.slotCount > 1 ? "x" : ""} · {r.horseCount} cheva{r.horseCount > 1 ? "ux" : "l"}
          {r.distanceKm !== null ? ` · ${r.distanceKm} km` : ""}
        </P>
        {r.me?.isInitiator ? <P small>Votre demande</P> : r.me?.response ? <P small>Votre réponse : {RELAY_RESPONSE_STATUS_LABELS[r.me.response].toLowerCase()}</P> : null}
      </Card>
    </Pressable>
  );
}
