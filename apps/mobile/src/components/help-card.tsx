import { router } from "expo-router";
import { Pressable, View } from "react-native";
import { HELP_CATEGORY_RULES, HELP_KIND_LABELS, HELP_RESPONSE_STATUS_LABELS, formatQuantity } from "@equideos/shared";
import { colors } from "../lib/theme";
import { formatDayTime } from "../lib/time";
import type { HelpSummary } from "../lib/types";
import { Card, HelpStatusBadge, P, UrgentBadge } from "./ui";

export function HelpCard({ help: h }: { help: HelpSummary }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${HELP_KIND_LABELS[h.kind]} ${h.product} à ${h.commune}`} onPress={() => router.push(`/depanner/${h.id}`)}>
      <Card accent={colors.blue}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <P small style={{ fontWeight: "700", color: colors.blue, flex: 1 }}>
            {HELP_KIND_LABELS[h.kind]} · {HELP_CATEGORY_RULES[h.category].label}
          </P>
          {h.urgent ? <UrgentBadge /> : null}
          <HelpStatusBadge status={h.status} closeReason={h.closeReason} exchange={h.exchangeInProgress} />
        </View>
        <P style={{ fontWeight: "700" }}>{h.product}</P>
        <P small muted>
          {formatQuantity(h.quantity, h.unit)} · {h.commune}
          {h.distanceKm !== null && !h.me?.isInitiator ? ` · ${h.distanceKm} km` : ""}
          {h.status === "open" ? ` · jusqu'au ${formatDayTime(h.deadlineAt).replace(/ à .*$/, "")}` : ""}
        </P>
        {h.me?.isInitiator ? (
          <P small>Votre annonce{h.responseCount !== null ? ` · ${h.responseCount} réponse${h.responseCount > 1 ? "s" : ""}` : ""}</P>
        ) : h.me?.response ? (
          <P small>Votre réponse : {HELP_RESPONSE_STATUS_LABELS[h.me.response].toLowerCase()}</P>
        ) : null}
      </Card>
    </Pressable>
  );
}
