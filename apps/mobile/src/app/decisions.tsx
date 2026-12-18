import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { CONTEST_CHANNEL_LABELS, CONTEST_WINDOW_MONTHS, CRC_PHONE, formatShortFr } from "@equideos/shared";
import { Button, Card, ErrorState, ErrorText, Field, Loading, P, Screen, SectionLabel, Title } from "../components/ui";
import { api } from "../lib/api";
import { colors, space } from "../lib/theme";
import type { ModerationDecision } from "../lib/types";

const day = (iso: string) => formatShortFr(new Date(iso));

/**
 * Décisions du service client qui me concernent, avec leur motif, et contestation pendant 6 mois.
 * Accessible aussi quand le compte est suspendu.
 */
export default function Decisions() {
  const q = useQuery({ queryKey: ["my-decisions"], queryFn: () => api<{ items: ModerationDecision[] }>("/v1/me/decisions") });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />;
  const items = q.data?.items ?? [];
  return (
    <Screen>
      <Title>Décisions me concernant</Title>
      <P muted>
        Quand le service client retire une annonce, masque un message ou un avis, ou suspend un compte, il vous en donne le motif. Vous pouvez contester
        gratuitement pendant {CONTEST_WINDOW_MONTHS} mois : une autre personne que celle qui a décidé réexamine et vous répond.
      </P>
      {items.length === 0 ? <P muted>Aucune décision ne vous concerne. Tant mieux !</P> : null}
      {items.map((d) => (
        <DecisionCard key={d.id} d={d} />
      ))}
      <P small muted>
        Vous pouvez aussi contester par téléphone au {CRC_PHONE}, saisir un médiateur certifié par l'Arcom, ou le juge.
      </P>
    </Screen>
  );
}

function DecisionCard({ d }: { d: ModerationDecision }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const send = useMutation({
    mutationFn: () => api<ModerationDecision>(`/v1/me/decisions/${d.id}/contest`, { method: "POST", body: { text: text.trim() } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["my-decisions"] }),
  });
  const accent = d.status === "reversed" ? colors.green : d.status === "contested" ? colors.blue : colors.danger;
  return (
    <Card accent={accent}>
      <SectionLabel>{d.label}</SectionLabel>
      <P small muted>Décision du {day(d.decidedAt)}</P>
      <P>Motif : {d.reason}</P>
      {d.contest ? (
        <View style={{ gap: space(0.5) }}>
          <P small muted>
            Contestée le {day(d.contest.at)} {CONTEST_CHANNEL_LABELS[d.contest.channel]}
          </P>
          <P small>« {d.contest.text} »</P>
        </View>
      ) : null}
      {d.status === "contested" ? <P style={{ color: colors.blue }}>Réexamen en cours par le service client.</P> : null}
      {d.answer ? (
        <P style={{ color: d.answer.outcome === "reversed" ? colors.green : colors.ink }}>
          {d.answer.outcome === "reversed" ? "Décision annulée" : "Décision maintenue"} le {day(d.answer.at)} : {d.answer.reason}
        </P>
      ) : null}
      {d.canContest && !open ? (
        <>
          <Button kind="secondary" label="Contester cette décision" onPress={() => setOpen(true)} />
          <P small muted>Possible jusqu'au {day(d.contestDeadlineAt)}.</P>
        </>
      ) : null}
      {d.canContest && open ? (
        <View style={{ gap: space(1) }}>
          <Field
            label="Pourquoi contestez-vous ?"
            multiline
            value={text}
            onChangeText={setText}
            maxLength={1000}
            placeholder="Ex. Le sac était fermé, la photo montrait un autre sac."
            help="Donnez les faits utiles : la personne qui réexamine ne connaît que ce que vous écrivez et la décision."
          />
          {send.error ? <ErrorText>{(send.error as Error).message}</ErrorText> : null}
          <Button label="Envoyer ma contestation" disabled={text.trim().length < 10} busy={send.isPending} onPress={() => send.mutate()} />
          <Button kind="link" label="Annuler" onPress={() => setOpen(false)} />
        </View>
      ) : null}
    </Card>
  );
}
