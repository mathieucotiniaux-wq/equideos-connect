import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Switch, View } from "react-native";
import { Text } from "../../components/text";
import { CRC_PHONE, DEADLINE_MAX_DAYS, DEADLINE_MIN_DAYS, addDaysYmd, formatEuros, parisYmd, parseEurosInput } from "@equideos/shared";
import { Button, Card, ErrorText, Field, P, Screen, SectionLabel } from "../../components/ui";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { colors } from "../../lib/theme";
import type { OrderSummary } from "../../lib/types";

const toIso = (fr: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(fr);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const toFr = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Créer une commande : on montre d'abord les commandes ouvertes de la même zone (anti-doublon),
 * puis le brouillon est créé et publié. L'identifiant EC apparaît dès la création.
 */
export default function NouvelleCommande() {
  const { state } = useAuth();
  const qc = useQueryClient();
  const defaultPostal = state.status === "signedIn" ? state.me.postalCode : "";
  const [postalCode, setPostalCode] = useState(defaultPostal);
  // Le profil peut arriver après le premier rendu : on préremplit dès qu'il est connu.
  useEffect(() => {
    if (defaultPostal) setPostalCode((current) => current || defaultPostal);
  }, [defaultPostal]);
  const [deadline, setDeadline] = useState(toFr(addDaysYmd(parisYmd(new Date()), 21)));
  const [estimate, setEstimate] = useState("");
  const [description, setDescription] = useState("");
  const [receiverLater, setReceiverLater] = useState(false);
  const [createAnyway, setCreateAnyway] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const validPostal = /^\d{5}$/.test(postalCode);
  const zone = useQuery({
    queryKey: ["zone", postalCode],
    enabled: validPostal,
    queryFn: () => api<{ zone: string; thresholdCents: number | null; groupOrderAllowed: boolean }>(`/v1/zones/lookup?postal_code=${postalCode}`),
    retry: false,
  });
  const similar = useQuery({
    queryKey: ["similar", postalCode],
    enabled: validPostal,
    queryFn: () => api<{ items: OrderSummary[] }>(`/v1/group-orders/similar?postal_code=${postalCode}`),
  });

  const estimateCents = parseEurosInput(estimate);
  const deadlineIso = toIso(deadline);
  const hasSimilar = (similar.data?.items.length ?? 0) > 0;

  const submit = async () => {
    if (!estimateCents || !deadlineIso) return;
    setBusy(true);
    setError(null);
    try {
      const { id } = await api<{ id: string; ecCode: string }>("/v1/group-orders", {
        method: "POST",
        body: { postalCode, deadline: deadlineIso, estimateCents, description: description || undefined, receiverLater },
      });
      try {
        await api(`/v1/group-orders/${id}/publish`, { method: "POST" });
      } catch (e) {
        // Le brouillon reste enregistré : on l'ouvre pour que le membre corrige.
        setError(e instanceof ApiError ? `Brouillon enregistré, publication impossible : ${e.message}` : "Brouillon enregistré.");
      }
      await qc.invalidateQueries({ queryKey: ["group-orders"] });
      router.replace(`/commander/${id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Création impossible.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Card>
        <Field label="Code postal du point de livraison" keyboardType="number-pad" maxLength={5} value={postalCode} onChangeText={setPostalCode} />
        {zone.data ? (
          zone.data.groupOrderAllowed ? (
            <P small>
              {zone.data.zone.replace("Z", "Zone ")} · franco {formatEuros(zone.data.thresholdCents!)} HT, figé à la création.
            </P>
          ) : (
            <ErrorText>Pas de commande groupée dans cette zone : Équidéos n'y livre pas régulièrement.</ErrorText>
          )
        ) : zone.error ? (
          <ErrorText>{(zone.error as Error).message}</ErrorText>
        ) : null}
      </Card>

      {hasSimilar && !createAnyway ? (
        <Card accent={colors.orange}>
          <SectionLabel>{similar.data!.items.length} commande(s) déjà ouverte(s) près de vous</SectionLabel>
          {similar.data!.items.map((o) => (
            <View key={o.id} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <P small style={{ flex: 1 }}>
                {o.commune} · {o.distanceKm ?? "?"} km · {o.status === "franco_reached" ? "franco atteint" : `${formatEuros(o.totals.totalCents)} HT`}
              </P>
              <Button kind="secondary" label="Rejoindre" onPress={() => router.replace(`/commander/${o.id}`)} />
            </View>
          ))}
          <Button kind="link" label="Créer quand même" onPress={() => setCreateAnyway(true)} />
        </Card>
      ) : (
        <Card>
          <Field
            label="Date limite d'inscription"
            placeholder="JJ/MM/AAAA"
            value={deadline}
            onChangeText={setDeadline}
            help={`Entre ${DEADLINE_MIN_DAYS} et ${DEADLINE_MAX_DAYS} jours après la publication.`}
            error={deadline && !deadlineIso ? "Format JJ/MM/AAAA" : null}
          />
          <Field label="Mon estimation (HT)" keyboardType="decimal-pad" placeholder="120" value={estimate} onChangeText={setEstimate} help="Visible par vous seul. Les autres voient le cumul." error={estimate && !estimateCents ? "Montant invalide" : null} />
          <View style={{ gap: 4 }}>
            <P small>Réceptionnaire</P>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}>
              <Switch value={receiverLater} onValueChange={setReceiverLater} accessibilityLabel="Un participant volontaire, plus tard" trackColor={{ true: colors.orange }} />
              <Text style={{ flex: 1, color: colors.ink }}>{receiverLater ? "Un participant volontaire, plus tard (vous restez réceptionnaire en attendant)" : "Moi"}</Text>
            </View>
          </View>
          <Field label="Description (facultatif)" multiline value={description} onChangeText={setDescription} placeholder="Livraison à l'écurie, on se répartit les sacs à l'arrivée." />
          {error ? <ErrorText>{error}</ErrorText> : null}
          <Button label="Créer et publier" onPress={submit} busy={busy} disabled={!validPostal || !estimateCents || !deadlineIso || zone.data?.groupOrderAllowed === false} />
          <P small muted>Un identifiant EC vous sera donné : citez-le en commentaire de votre commande sur equideos.fr ou au {CRC_PHONE}.</P>
        </Card>
      )}
    </Screen>
  );
}
