import { View } from "react-native";
import { colors } from "../lib/theme";
import type { TrustCounters } from "../lib/types";
import { P } from "./ui";

/** Compteurs factuels sur 12 mois glissants : aucune note, aucun classement. */
export function TrustCountersView({ c }: { c: TrustCounters }) {
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Stat n={c.relaysDone} label={`relais réalisé${c.relaysDone > 1 ? "s" : ""}`} />
      <Stat n={c.lateCancellations} label={`annulation${c.lateCancellations > 1 ? "s" : ""} de dernière minute`} />
    </View>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <View style={{ flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 12, backgroundColor: colors.card }}>
      <P style={{ fontSize: 24, fontWeight: "700" }}>{n}</P>
      <P small muted>
        {label}
      </P>
    </View>
  );
}
