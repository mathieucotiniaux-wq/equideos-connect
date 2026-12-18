import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { formatShortFr, REVIEW_MAX_LENGTH, REVIEW_MIN_LENGTH } from "@equideos/shared";
import { Button, Card, ErrorState, ErrorText, Field, Loading, P, Screen, SectionLabel, Title } from "../components/ui";
import { api } from "../lib/api";
import { colors, space } from "../lib/theme";
import type { PendingReview } from "../lib/types";

const ACCENT = { relay: colors.green, help: colors.blue, adopt_my_foal: colors.teal } as const;

/** Avis à laisser après un échange abouti : 14 jours pour écrire, publication quand les deux ont écrit. */
export default function Avis() {
  const q = useQuery({ queryKey: ["reviews-pending"], queryFn: () => api<{ items: PendingReview[] }>("/v1/reviews/pending") });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />;
  const items = q.data?.items ?? [];
  return (
    <Screen>
      <Title>Avis à laisser</Title>
      <P muted>
        Quelques mots sur l'échange, sans note ni étoiles. Votre avis reste caché jusqu'à ce que l'autre membre ait écrit le sien, ou jusqu'à la fin des 14 jours.
        Il est ensuite visible 36 mois sur son profil.
      </P>
      {items.length === 0 ? <P muted>Aucun avis à laisser pour l'instant.</P> : null}
      {items.map((r) => (
        <PendingCard key={`${r.interactionId}-${r.subject.id}`} r={r} />
      ))}
    </Screen>
  );
}

function PendingCard({ r }: { r: PendingReview }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [done, setDone] = useState<null | boolean>(null);
  const send = useMutation({
    mutationFn: () => api<{ published: boolean }>("/v1/reviews", { method: "POST", body: { interactionId: r.interactionId, subjectId: r.subject.id, body: text.trim() } }),
    onSuccess: (res) => {
      setDone(res.published);
      void qc.invalidateQueries({ queryKey: ["member"] });
      setTimeout(() => void qc.invalidateQueries({ queryKey: ["reviews-pending"] }), 2500);
    },
  });
  const len = text.trim().length;
  return (
    <Card accent={ACCENT[r.service]}>
      <SectionLabel>{r.serviceLabel}</SectionLabel>
      <P>
        Avec <P style={{ fontWeight: "700" }}>{r.subject.pseudo}</P> · {r.commune}
      </P>
      <P small muted>
        À écrire avant le {formatShortFr(new Date(r.deadlineAt))}
        {r.theyWrote ? ` · ${r.subject.pseudo} a déjà écrit le sien : les deux seront publiés dès que vous aurez écrit.` : ""}
      </P>
      {done !== null ? (
        <P>{done ? "Merci ! Vos deux avis sont maintenant publiés." : `Merci ! Votre avis sera publié quand ${r.subject.pseudo} aura écrit le sien, ou à la fin des 14 jours.`}</P>
      ) : (
        <View style={{ gap: space(1) }}>
          <Field
            label="Votre avis"
            multiline
            value={text}
            onChangeText={setText}
            maxLength={REVIEW_MAX_LENGTH}
            placeholder="Ex. Ponctuelle et attentive avec mes juments, je recommande."
            help={`${len}/${REVIEW_MAX_LENGTH} caractères. Restez factuel : le service client peut masquer un avis déplacé.`}
          />
          {send.error ? <ErrorText>{(send.error as Error).message}</ErrorText> : null}
          <Button label="Publier mon avis" color={ACCENT[r.service]} disabled={len < REVIEW_MIN_LENGTH} busy={send.isPending} onPress={() => send.mutate()} />
        </View>
      )}
    </Card>
  );
}
