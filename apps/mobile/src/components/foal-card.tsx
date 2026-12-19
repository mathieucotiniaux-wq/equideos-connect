import { router } from "expo-router";
import { Image, Pressable, View } from "react-native";
import { FOAL_KIND_LABELS, FOAL_RESPONSE_STATUS_LABELS, FOAL_SEX_LABELS, FOAL_SIZE_LABELS, type FoalSex } from "@equideos/shared";
import { apiUrl } from "../lib/api";
import { colors, font } from "../lib/theme";
import { formatDayTime } from "../lib/time";
import type { FoalSummary } from "../lib/types";
import { Card, FoalStatusBadge, P, UrgentBadge } from "./ui";

/** « Pouliche de 2 jours » ou « Poulinière, perte il y a 5 jours ». */
export function foalHeadline(f: { kind: FoalSummary["kind"]; sex: string | null; days: number }): string {
  const d = `${f.days} jour${f.days > 1 ? "s" : ""}`;
  if (f.kind === "mare") return f.days === 0 ? "Poulinière, perte aujourd'hui" : `Poulinière, perte il y a ${d}`;
  const who = f.sex === "female" ? "Pouliche" : f.sex === "male" ? "Poulain" : "Poulain";
  return f.days === 0 ? `${who} né${f.sex === "female" ? "e" : ""} aujourd'hui` : `${who} de ${d}`;
}

export function FoalCard({ foal: f }: { foal: FoalSummary }) {
  const urgent = f.kind === "orphan" && f.status === "open";
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${FOAL_KIND_LABELS[f.kind]} à ${f.commune}`} onPress={() => router.push(`/adopt/${f.id}`)}>
      <Card accent={colors.teal}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <P small style={{ fontWeight: "700", color: colors.tealText, flex: 1, minWidth: 120 }}>
            {FOAL_KIND_LABELS[f.kind]}
          </P>
          {urgent ? <UrgentBadge /> : null}
          <FoalStatusBadge status={f.status} proposal={f.hasProposal} />
        </View>
        <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
          <View style={{ flex: 1, gap: 4 }}>
            <P style={[font("Rubik", 600), { fontSize: 17 }]}>{foalHeadline(f)}</P>
            <P small muted>
              {[f.breed, FOAL_SIZE_LABELS[f.size].toLowerCase(), f.kind === "orphan" && f.sex ? FOAL_SEX_LABELS[f.sex as FoalSex].toLowerCase() : null].filter(Boolean).join(" · ")}
            </P>
            <P small muted>
              {f.commune}
              {f.distanceKm !== null && !f.me?.isInitiator ? ` · ${f.distanceKm} km` : ""}
              {f.status === "open" ? ` · jusqu'au ${formatDayTime(f.deadlineAt)}` : ""}
            </P>
          </View>
          {f.photo ? (
            <Image source={{ uri: apiUrl(f.photo.url) }} accessibilityIgnoresInvertColors style={{ width: 64, height: 64, borderRadius: 8, backgroundColor: colors.border }} />
          ) : null}
        </View>
        {f.me?.isInitiator ? (
          <P small>
            Votre annonce{f.responseCount !== null ? ` · ${f.responseCount} réponse${f.responseCount > 1 ? "s" : ""}` : ""}
          </P>
        ) : f.me?.response ? (
          <P small>Votre réponse : {FOAL_RESPONSE_STATUS_LABELS[f.me.response].toLowerCase()}</P>
        ) : null}
      </Card>
    </Pressable>
  );
}
