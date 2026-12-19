import { View } from "react-native";
import { colors, font, shadow } from "../lib/theme";
import type { TrustCounters } from "../lib/types";
import { P } from "./ui";

/** Compteurs factuels sur 12 mois glissants : aucune note, aucun classement. */
export function TrustCountersView({ c }: { c: TrustCounters }) {
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Stat n={c.relaysDone} label={`relais réalisé${c.relaysDone > 1 ? "s" : ""}`} />
      <Stat n={c.helpsResolved} label={`dépannage${c.helpsResolved > 1 ? "s" : ""} résolu${c.helpsResolved > 1 ? "s" : ""}`} />
      <Stat n={c.lateCancellations} label={`annulation${c.lateCancellations > 1 ? "s" : ""} de dernière minute`} />
    </View>
  );
}

/** Les mêmes compteurs sur une ligne (fiches d'annonce). */
export function TrustLine({ c }: { c: TrustCounters }) {
  const s = (n: number) => (n > 1 ? "s" : "");
  return (
    <P small muted>
      {c.relaysDone} relais réalisé{s(c.relaysDone)} · {c.helpsResolved} dépannage{s(c.helpsResolved)} résolu{s(c.helpsResolved)} · {c.lateCancellations} annulation{s(c.lateCancellations)} de dernière minute (12 mois)
    </P>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <View style={[{ flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 12, backgroundColor: colors.card }, shadow.card]}>
      <P style={[font("Rubik", 600), { fontSize: 28, lineHeight: 34 }]}>{n}</P>
      <P small muted>
        {label}
      </P>
    </View>
  );
}
