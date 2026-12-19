import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Platform, StyleSheet, Switch, View } from "react-native";
import { Text } from "../components/text";
import { useState } from "react";
import { Button, Card, ErrorState, ErrorText, Loading, P, Screen } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { colors, fonts, space } from "../lib/theme";

type Service = "group_order" | "relay" | "help" | "adopt_my_foal";
const TABS: { service: Service; label: string; color: string }[] = [
  { service: "group_order", label: "Commander ensemble", color: colors.orange },
  { service: "relay", label: "Trouver un relais", color: colors.green },
  { service: "help", label: "Se dépanner", color: colors.blue },
  { service: "adopt_my_foal", label: "Adopt my foal", color: colors.teal },
];

interface Pref {
  event: string;
  label: string;
  locked: boolean;
  push: boolean;
  email: boolean;
  /** Alerte « Poulain orphelin » : rayon de 20 à 200 km. */
  radiusKm?: number;
}
const RADII = [20, 50, 100, 150, 200] as const;

/** Réglages par événement : notification sur le téléphone et/ou courriel. Enregistré à chaque changement. */
export default function Notifications() {
  const qc = useQueryClient();
  const [service, setService] = useState<Service>("group_order");
  const key = ["notification-preferences", service];
  const url = `/v1/me/notification-preferences?service=${service}`;
  const tint = TABS.find((t) => t.service === service)!.color;
  const q = useQuery({ queryKey: key, queryFn: () => api<{ items: Pref[] }>(url) });
  const save = useMutation({
    mutationFn: (item: Pref) => api<{ items: Pref[] }>(url, { method: "PUT", body: { items: [{ event: item.event, push: item.push, email: item.email, radiusKm: item.radiusKm }] } }),
    onMutate: async (item) => {
      qc.setQueryData<{ items: Pref[] }>(key, (old) => old && { items: old.items.map((p) => (p.event === item.event ? item : p)) });
    },
    onSuccess: (data) => qc.setQueryData(key, data),
    onError: () => void qc.invalidateQueries({ queryKey: key }),
  });

  const tabs = (
    <View style={{ flexDirection: "row", gap: space(1), flexWrap: "wrap" }}>
      {TABS.map((t) => (
        <Button key={t.service} color={t.service === "group_order" ? undefined : t.color} kind={service === t.service ? "primary" : "secondary"} label={t.label} onPress={() => setService(t.service)} />
      ))}
    </View>
  );
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorState message={(q.error as Error)?.message ?? "Réglages indisponibles."} onRetry={() => void q.refetch()} />;

  return (
    <Screen>
      {tabs}
      <P muted small>
        {service === "adopt_my_foal" ? "Les alertes « Poulain orphelin » arrivent même la nuit : un orphelin doit être nourri vite. Elles vont par défaut aux membres dont la structure inclut l'élevage. " : ""}
        Réglages par service. « Téléphone » : notification sur vos appareils connectés{Platform.OS === "web" ? " (application mobile)" : ""}. « Courriel » : à votre adresse de connexion. Les messages ne contiennent jamais de montant ni le texte des conversations.
      </P>
      {save.error ? <ErrorText>{save.error instanceof ApiError ? save.error.message : "Enregistrement impossible."}</ErrorText> : null}
      <Card>
        <View style={styles.head}>
          <Text style={[styles.headText, { flex: 1, width: undefined, textAlign: "left" }]}>Événement</Text>
          <Text style={styles.headText}>Téléphone</Text>
          <Text style={styles.headText}>Courriel</Text>
        </View>
        {q.data.items.map((p) => (
          <View key={p.event} style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{p.label}</Text>
              {p.locked ? <Text style={styles.locked}>Toujours envoyée</Text> : null}
              {p.radiusKm !== undefined ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 4, marginBottom: 6 }}>
                  {RADII.map((r) => (
                    <Text
                      key={r}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: p.radiusKm === r }}
                      onPress={() => save.mutate({ ...p, radiusKm: r })}
                      style={[styles.radius, p.radiusKm === r && { backgroundColor: colors.tealSoft, borderColor: colors.teal, color: colors.tealText, fontWeight: "700" }]}
                    >
                      {r} km
                    </Text>
                  ))}
                </View>
              ) : null}
            </View>
            <View style={styles.cell}>
              <Switch
                accessibilityLabel={`${p.label} : téléphone`}
                value={p.push}
                disabled={p.locked}
                onValueChange={(v) => save.mutate({ ...p, push: v })}
                trackColor={{ true: tint, false: colors.border }}
                thumbColor="#FFFFFF"
                {...{ activeThumbColor: "#FFFFFF" }}
              />
            </View>
            <View style={styles.cell}>
              <Switch
                accessibilityLabel={`${p.label} : courriel`}
                value={p.email}
                disabled={p.locked}
                onValueChange={(v) => save.mutate({ ...p, email: v })}
                trackColor={{ true: tint, false: colors.border }}
                thumbColor="#FFFFFF"
                {...{ activeThumbColor: "#FFFFFF" }}
              />
            </View>
          </View>
        ))}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", gap: space(1), paddingBottom: space(1), borderBottomWidth: 1, borderBottomColor: colors.border },
  headText: { fontSize: 12, color: colors.muted, fontWeight: "700", width: 72, textAlign: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: space(1), minHeight: 52, borderBottomWidth: 1, borderBottomColor: colors.border },
  label: { fontSize: fonts.small, color: colors.ink },
  locked: { fontSize: 12, color: colors.muted },
  cell: { width: 72, alignItems: "center" },
  radius: { fontSize: 12, color: colors.ink, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4, overflow: "hidden" },
});
