import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../components/text";
import { SafeAreaView } from "react-native-safe-area-context";
import { MapItemCard } from "../../components/map-item-card";
import { OrdersMap } from "../../components/orders-map";
import { ErrorText, Loading, P } from "../../components/ui";
import { api } from "../../lib/api";
import { bboxAround, FRANCE_BOUNDS, normalizeBbox, type Bbox, type MapResponse } from "../../lib/map";
import { colors, fonts, inkOn, space } from "../../lib/theme";

const SERVICES = [
  { key: "group_order", label: "Commander ensemble", color: colors.orange },
  { key: "relay", label: "Trouver un relais", color: colors.green },
  { key: "help", label: "Se dépanner", color: colors.blue },
  { key: "adopt_my_foal", label: "Adopt my foal", color: colors.teal },
] as const;
type ServiceKey = (typeof SERVICES)[number]["key"];

/**
 * Carte multi-services. Positions approximatives : un repère par commune, jamais d'adresse.
 * Premier affichage cadré sur la commune et le rayon du membre ; ensuite, la carte suit ses déplacements.
 */
export default function Carte() {
  const [bbox, setBbox] = useState<Bbox | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [asList, setAsList] = useState(false);
  /** Service choisi dans la légende ; null = tous. */
  const [only, setOnly] = useState<ServiceKey | null>(null);

  // Premier appel : un cadre large sur la France pour obtenir le centre du membre, puis le cadre réel de la carte.
  const request = normalizeBbox(bbox ?? FRANCE_BOUNDS);
  const q = useQuery({
    queryKey: ["map", ...request],
    queryFn: () => api<MapResponse>(`/v1/map?bbox=${request.join(",")}`),
    placeholderData: keepPreviousData,
  });
  const initialBounds = useMemo<Bbox | null>(() => {
    if (!q.data) return null;
    return q.data.center ? bboxAround(q.data.center.lat, q.data.center.lon, q.data.radiusKm) : FRANCE_BOUNDS;
    // Calculé une seule fois, au premier résultat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data !== undefined]);

  const groups = useMemo(
    () =>
      (q.data?.groups ?? [])
        .map((g) => (only ? { ...g, items: g.items.filter((i) => i.service === only) } : g))
        .filter((g) => g.items.length > 0),
    [q.data, only],
  );
  const group = groups.find((g) => g.key === selected) ?? null;
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <SafeAreaView style={styles.screen} edges={["left", "right"]}>
      <View style={styles.legend}>
        {/* Sur plusieurs lignes : les quatre services restent visibles sans faire défiler. */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space(1), paddingHorizontal: space(2) }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: only === null }}
            onPress={() => setOnly(null)}
            style={[styles.chip, only === null && styles.chipOn]}
          >
            <Text style={[styles.chipText, only === null && styles.chipTextOn]}>Tout</Text>
          </Pressable>
          {SERVICES.map((s) => {
            const on = only === s.key;
            return (
              <Pressable
                key={s.key}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`Afficher seulement ${s.label}`}
                onPress={() => {
                  setSelected(null);
                  setOnly(on ? null : s.key);
                }}
                style={[styles.chip, on && { backgroundColor: s.color, borderColor: s.color }]}
              >
                <View style={[styles.dot, { backgroundColor: on ? inkOn(s.color) : s.color }]} />
                <Text style={[styles.chipText, on && styles.chipTextOn, on && { color: inkOn(s.color) }]}>{s.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={{ flex: 1 }}>
        {asList ? (
          <ScrollView contentContainerStyle={{ padding: space(2), gap: space(2) }}>
            {groups.length === 0 ? <P muted>Aucune annonce dans cette zone.</P> : null}
            {groups.flatMap((g) => g.items).map((o) => (
              <MapItemCard key={o.id} item={o} />
            ))}
          </ScrollView>
        ) : initialBounds ? (
          <OrdersMap
            initialBounds={initialBounds}
            groups={groups}
            selectedKey={selected}
            onSelect={setSelected}
            onBoundsChange={(b) => setBbox(b)}
          />
        ) : (
          <Loading />
        )}
        {q.isFetching && initialBounds && !asList ? (
          <View style={styles.fetching} pointerEvents="none">
            <Text style={styles.fetchingText}>Actualisation…</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.panel}>
        {q.error ? <ErrorText>{(q.error as Error).message}</ErrorText> : null}
        {group && !asList ? (
          <ScrollView style={{ maxHeight: 300 }} contentContainerStyle={{ gap: space(1.5) }}>
            <View style={styles.panelHead}>
              <Text style={styles.panelTitle}>{group.commune}</Text>
              <Pressable accessibilityRole="button" onPress={() => setSelected(null)} hitSlop={12}>
                <Text style={styles.link}>Fermer</Text>
              </Pressable>
            </View>
            {group.items.map((o) => (
              <MapItemCard key={o.id} item={o} />
            ))}
          </ScrollView>
        ) : (
          <View style={styles.panelHead}>
            <P small muted style={{ flex: 1 }}>
              {total === 0 ? "Aucune annonce dans cette zone." : `${total} annonce${total > 1 ? "s" : ""} ici. ${asList ? "" : "Touchez un repère pour les voir."}`}
              {q.data?.truncated ? " Zoomez pour tout afficher." : ""}
            </P>
            <Pressable accessibilityRole="button" onPress={() => setAsList((v) => !v)} hitSlop={12}>
              <Text style={styles.link}>{asList ? "Voir la carte" : "Voir en liste"}</Text>
            </Pressable>
          </View>
        )}
        <P small muted>Positions approximatives, à l'échelle de la commune.</P>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  legend: { paddingVertical: space(1), borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.background },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space(1.5), height: 32, borderRadius: 16, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  dot: { width: 10, height: 10, borderRadius: 5 },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: fonts.small, color: colors.ink },
  chipTextOn: { color: "#FFFFFF", fontWeight: "700" },
  panel: { backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.border, padding: space(2), gap: space(1) },
  panelHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space(1) },
  panelTitle: { fontSize: fonts.body, fontWeight: "700", color: colors.ink },
  link: { fontSize: fonts.small, color: colors.orangeText, fontWeight: "700", textDecorationLine: "underline" },
  fetching: { position: "absolute", top: space(1), alignSelf: "center", backgroundColor: colors.card, borderRadius: 12, paddingHorizontal: space(1.5), paddingVertical: 4, borderWidth: 1, borderColor: colors.border },
  fetchingText: { fontSize: 12, color: colors.muted },
});
