import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { Text } from "./text";
import { formatShortFr, REVIEW_MAX_LENGTH, REVIEW_MIN_LENGTH } from "@equideos/shared";
import { Button, Card, ErrorText, Field, P } from "./ui";
import { api } from "../lib/api";
import { colors, fonts, space } from "../lib/theme";
import type { PublicReview } from "../lib/types";

const ACCENT = { relay: colors.green, help: colors.blue, adopt_my_foal: colors.teal } as const;

/** Avis publiés sur un membre. Sur son propre profil, le membre peut répondre une fois ou signaler un avis. */
export function ReviewList({ reviews, pseudo }: { reviews: PublicReview[]; pseudo: string }) {
  if (reviews.length === 0) return <P muted>Pas encore d'avis.</P>;
  return (
    <View style={{ gap: space(1.5) }}>
      {reviews.map((r) => (
        <ReviewCard key={r.id} r={r} pseudo={pseudo} />
      ))}
    </View>
  );
}

function ReviewCard({ r, pseudo }: { r: PublicReview; pseudo: string }) {
  const qc = useQueryClient();
  const [panel, setPanel] = useState<null | "reply" | "report">(null);
  const [text, setText] = useState("");
  const act = useMutation({
    mutationFn: () =>
      panel === "reply"
        ? api(`/v1/reviews/${r.id}/reply`, { method: "POST", body: { body: text.trim() } })
        : api(`/v1/reviews/${r.id}/report`, { method: "POST", body: { reason: text.trim() } }),
    onSuccess: () => {
      setPanel(null);
      setText("");
      void qc.invalidateQueries({ queryKey: ["member"] });
    },
  });
  const min = panel === "reply" ? REVIEW_MIN_LENGTH : 5;
  return (
    <Card accent={ACCENT[r.service]}>
      <P small muted>
        {r.serviceLabel} le {formatShortFr(new Date(r.exchangedAt))} · {r.author} · publié le {formatShortFr(new Date(r.publishedAt))}
      </P>
      <P>{r.body}</P>
      {r.reply ? (
        <View style={{ borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: space(1.5) }}>
          <P small muted>
            Réponse de {pseudo}
          </P>
          <P small>{r.reply.body}</P>
        </View>
      ) : null}
      {r.reported ? <P small muted>Signalé au service client.</P> : null}
      {panel ? (
        <View style={{ gap: space(1) }}>
          <Field
            label={panel === "reply" ? "Votre réponse (publique, une seule fois)" : "Pourquoi signalez-vous cet avis ?"}
            multiline
            value={text}
            onChangeText={setText}
            maxLength={REVIEW_MAX_LENGTH}
            help={panel === "reply" ? "Visible sous l'avis, par tous les membres." : "Le service client peut le masquer s'il est déplacé ou sans lien avec l'échange."}
          />
          {act.error ? <ErrorText>{(act.error as Error).message}</ErrorText> : null}
          <View style={{ flexDirection: "row", gap: space(1) }}>
            <View style={{ flex: 1 }}>
              <Button label="Annuler" kind="secondary" onPress={() => setPanel(null)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label={panel === "reply" ? "Répondre" : "Signaler"} kind={panel === "reply" ? "primary" : "danger"} disabled={text.trim().length < min} busy={act.isPending} onPress={() => act.mutate()} />
            </View>
          </View>
        </View>
      ) : r.canReply || r.canReport ? (
        <View style={{ flexDirection: "row", gap: space(2) }}>
          {r.canReply ? <Link label="Répondre" onPress={() => setPanel("reply")} /> : null}
          {r.canReport ? <Link label="Signaler" onPress={() => setPanel("report")} /> : null}
        </View>
      ) : null}
    </Card>
  );
}

const Link = ({ label, onPress }: { label: string; onPress: () => void }) => (
  <Pressable accessibilityRole="button" onPress={onPress} hitSlop={8}>
    <Text style={{ fontSize: fonts.small, color: colors.muted, textDecorationLine: "underline" }}>{label}</Text>
  </Pressable>
);
