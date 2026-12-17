import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { CRC_PHONE, GROUP_ORDER_STATUS_LABELS, endOfParisDay, formatEuros, formatShortFr, parseEurosInput } from "@equideos/shared";
import { Button, Card, EquideosLink, ErrorText, Field, Loading, P, Screen, SectionLabel } from "../../../components/ui";
import { api, ApiError } from "../../../lib/api";
import { confirmAction } from "../../../lib/confirm";
import { colors } from "../../../lib/theme";
import type { OrderView } from "../../../lib/types";

/** Déclarer mon avancement : Intéressé → Commande passée → Commande réglée. */
export default function Avancement() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["group-order", id], queryFn: () => api<OrderView>(`/v1/group-orders/${id}`) });
  const [actual, setActual] = useState("");
  const [reason, setReason] = useState("");
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api<{ result?: { warning?: string } }>(`/v1/group-orders/${id}/participation/${path}`, { method: "POST", body }),
    onSuccess: async (res) => {
      setError(null);
      setWarning(res?.result?.warning === "FRANCO_NOT_REACHED" ? "Le franco n'est pas encore atteint : si le groupe échoue, la livraison risque d'être facturée." : null);
      await qc.invalidateQueries();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Action impossible."),
  });

  if (q.isLoading || !q.data) return <Loading />;
  const o = q.data;
  const me = o.me;
  if (!me) return null;
  const can = (a: string) => o.allowedActions.includes(a as never);
  const step = me.status === "paid" ? 3 : me.status === "placed" ? 2 : 1;
  const actualCents = parseEurosInput(actual);

  return (
    <Screen>
      <P muted>
        {o.ecCode} · {GROUP_ORDER_STATUS_LABELS[o.status].toLowerCase()}
      </P>
      <Card>
        <SectionLabel>Le groupe</SectionLabel>
        <P>
          {o.progress.placedCount} sur {o.participantCount} participants ont passé leur commande.
        </P>
        <P small muted>Le groupe est complété quand chacun a déclaré sa commande réglée.</P>
      </Card>

      <Card>
        <SectionLabel>Ma commande</SectionLabel>
        <Step n={1} done={step > 1} current={step === 1} title="Intéressé" text={`Estimation : ${formatEuros(me.estimateCents)} HT`} />
        <Step n={2} done={step > 2} current={step === 2} title="Commande passée" text={`Sur equideos.fr ou au ${CRC_PHONE}, en citant ${o.ecCode}.`} />
        <Step n={3} done={step === 3} current={false} title="Commande réglée" text="À déclarer une fois le paiement fait." />
      </Card>

      {can("declare_placed") ? (
        <Card accent={colors.orange}>
          {o.status === "seeking" ? <P small>Conseil : attendez le franco avant de commander.</P> : null}
          <Field label="Montant HT réellement commandé (facultatif)" keyboardType="decimal-pad" placeholder={String(me.estimateCents / 100)} value={actual} onChangeText={setActual} help="Remplace votre estimation pour que la barre reflète les vraies commandes." />
          <Button label="J'ai passé ma commande" busy={m.isPending} onPress={() => m.mutate({ path: "placed", body: actualCents ? { actualCents } : {} })} />
          <EquideosLink />
        </Card>
      ) : null}
      {can("declare_paid") ? <Button label="J'ai réglé ma commande" busy={m.isPending} onPress={() => m.mutate({ path: "paid" })} /> : null}
      {can("cancel_my_order") ? (
        <Card>
          <Field label="Annuler ma commande : motif" value={reason} onChangeText={setReason} />
          <Button
            kind="danger"
            label="Annuler ma commande"
            disabled={reason.trim().length < 5}
            onPress={async () => {
              if (await confirmAction("Annuler votre commande ?", "L'initiateur sera prévenu. Cette action est définitive.")) m.mutate({ path: "cancel", body: { reason: reason.trim() } });
            }}
          />
        </Card>
      ) : null}
      {warning ? <P style={{ color: colors.orangeText }}>{warning}</P> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {me.nextReminder ? <P small muted>Rappel le {formatShortFr(endOfParisDay(me.nextReminder))} si votre statut n'a pas changé.</P> : null}
    </Screen>
  );
}

function Step({ n, title, text, done, current }: { n: number; title: string; text: string; done: boolean; current: boolean }) {
  return (
    <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
      <P style={{ fontWeight: "700", color: done ? colors.green : current ? colors.orangeText : colors.muted }}>{done ? "✓" : n}</P>
      <View style={{ flex: 1 }}>
        <P style={{ fontWeight: current ? "700" : "500" }}>
          {title}
          {done ? " · fait" : current ? " · en cours" : ""}
        </P>
        <P small muted>{text}</P>
      </View>
    </View>
  );
}
