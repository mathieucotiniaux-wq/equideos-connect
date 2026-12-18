import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Platform, StyleSheet, Switch, Text, View } from "react-native";
import { useState } from "react";
import { Button, Card, ErrorState, ErrorText, Loading, P, Screen } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { colors, fonts, space } from "../lib/theme";

type Service = "group_order" | "relay" | "help";
const TABS: { service: Service; label: string; color: string }[] = [
  { service: "group_order", label: "Commander ensemble", color: colors.orange },
  { service: "relay", label: "Trouver un relais", color: colors.green },
  { service: "help", label: "Se dépanner", color: colors.blue },
];

interface Pref {
  event: string;
  label: string;
  locked: boolean;
  push: boolean;
  email: boolean;
}

/** Réglages par événement : notification sur le téléphone et/ou courriel. Enregistré à chaque changement. */
export default function Notifications() {
  const qc = useQueryClient();
  const [service, setService] = useState<Service>("group_order");
  const key = ["notification-preferences", service];
  const url = `/v1/me/notification-preferences?service=${service}`;
  const tint = TABS.find((t) => t.service === service)!.color;
  const q = useQuery({ queryKey: key, queryFn: () => api<{ items: Pref[] }>(url) });
  const save = useMutation({
    mutationFn: (item: Pref) => api<{ items: Pref[] }>(url, { method: "PUT", body: { items: [{ event: item.event, push: item.push, email: item.email }] } }),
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
});
