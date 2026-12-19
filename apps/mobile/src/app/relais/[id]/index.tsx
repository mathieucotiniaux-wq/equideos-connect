import { ReportPost } from "../../../components/report-post";
import { ReviewPrompt } from "../../../components/review-prompt";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";
import { Text } from "../../../components/text";
import { RELAY_EXPERIENCE_LABELS, RELAY_TASK_LABELS, type RelayAction } from "@equideos/shared";
import { Button, Card, ErrorState, ErrorText, Field, Loading, P, RelayStatusBadge, ResponseBadge, SectionLabel, Title, UrgentBadge } from "../../../components/ui";
import { api, ApiError } from "../../../lib/api";
import { confirmAction } from "../../../lib/confirm";
import { colors, fonts, space } from "../../../lib/theme";
import { formatDayTime, formatSlot } from "../../../lib/time";
import type { RelayView } from "../../../lib/types";
import { TrustLine } from "../../../components/trust-counters";

type Panel = null | "respond" | "edit_response" | "cancel" | "back_out" | "contest" | "edit_details";

/** Fiche d'une demande de relais : les boutons affichés sont exactement ceux de `allowedActions`, calculés par le serveur. */
export default function FicheRelais() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["relay", id], queryFn: () => api<RelayView>(`/v1/relays/${id}`) });
  const [panel, setPanel] = useState<Panel>(null);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (m: { path: string; body?: unknown; method?: "POST" | "PUT" | "PATCH" }) => api<RelayView>(`/v1/relays/${id}${m.path}`, { method: m.method ?? "POST", body: m.body }),
    onSuccess: async (data) => {
      qc.setQueryData(["relay", id], data);
      setPanel(null);
      setText("");
      setError(null);
      await qc.invalidateQueries({ queryKey: ["relays"] });
      await qc.invalidateQueries({ queryKey: ["map"] });
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Action impossible."),
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data)
    return (
      <View style={{ padding: space(2) }}>
        <ErrorState message={(q.error as Error)?.message ?? "Demande introuvable."} onRetry={() => void q.refetch()} />
      </View>
    );
  const r = q.data;
  const can = (a: RelayAction) => r.allowedActions.includes(a);
  const run = (path: string, body?: unknown, method?: "POST" | "PUT" | "PATCH") => mutation.mutate({ path, body, method });
  const open = (p: Panel, initial = "", slots: string[] | null = null) => {
    setPanel(p);
    setText(initial);
    setPicked(slots);
    setError(null);
  };
  const slotLabel = (ids: string[] | null) =>
    ids === null ? "Tous les créneaux" : r.slots.filter((s) => ids.includes(s.id)).map((s) => formatSlot(s.startsAt, s.endsAt)).join(" ; ");
  const confirmedResponse = r.responses?.find((x) => x.status === "confirmed");
  const selectedResponse = r.responses?.find((x) => x.status === "selected");

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: space(2), gap: space(2), maxWidth: 720, width: "100%", alignSelf: "center" }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}
    >
      <View style={{ gap: 4 }}>
        <Title>Relais à {r.commune}</Title>
        <P muted>
          {r.initiator.isMe ? "Votre demande" : "Demandé par "}
          {!r.initiator.isMe ? (
            <Text style={{ color: colors.green, fontWeight: "700", textDecorationLine: "underline" }} accessibilityRole="link" onPress={() => router.push(`/membre/${encodeURIComponent(r.initiator.pseudo)}`)}>
              {r.initiator.pseudo}
            </Text>
          ) : null}
          {!r.initiator.isMe && r.initiator.professional ? " · Professionnel" : ""}
          {r.distanceKm !== null && !r.initiator.isMe ? ` · à ${r.distanceKm} km` : ""}
        </P>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <RelayStatusBadge status={r.status} />
          {r.urgent && !["confirmed", "done", "expired", "cancelled", "closed_undeclared"].includes(r.status) ? <UrgentBadge /> : null}
        </View>
        {!r.initiator.isMe ? <TrustLine c={r.initiator.counters} /> : null}
      </View>

      {r.status === "cancelled" && r.cancelReason ? (
        <Card>
          <P>Demande annulée. Motif : {r.cancelReason}</P>
        </Card>
      ) : null}

      <Card accent={colors.green}>
        <SectionLabel>Le besoin</SectionLabel>
        <P style={{ fontWeight: "700" }}>{r.tasks.map((t) => RELAY_TASK_LABELS[t]).join(" · ")}</P>
        <P>{r.description}</P>
        <P small muted>
          {r.horseCount} cheva{r.horseCount > 1 ? "ux" : "l"} · {RELAY_EXPERIENCE_LABELS[r.experience]}
        </P>
        {r.constraints ? <P small>Contraintes : {r.constraints}</P> : null}
        {can("edit_details") ? <Button kind="link" color={colors.green} label="Modifier la description" onPress={() => open("edit_details", r.description)} /> : null}
        {panel === "edit_details" ? (
          <View style={{ gap: space(1) }}>
            <Field label="Description" multiline value={text} onChangeText={setText} help="Se modifie à tout moment, sans prévenir les candidats." />
            <Button color={colors.green} label="Enregistrer" disabled={text.trim().length < 20} busy={mutation.isPending} onPress={() => run("", { description: text.trim() }, "PATCH")} />
          </View>
        ) : null}
      </Card>

      <Card>
        <SectionLabel>
          {r.slots.length} créneau{r.slots.length > 1 ? "x" : ""}
        </SectionLabel>
        {r.slots.map((s) => (
          <P key={s.id}>• {formatSlot(s.startsAt, s.endsAt)}</P>
        ))}
      </Card>

      {/* ───── Côté initiateur ───── */}
      {r.initiator.isMe ? (
        <>
          {r.status === "selected" && selectedResponse ? (
            <Card accent={colors.green}>
              <P>
                Vous avez retenu {selectedResponse.pseudo}. Il doit confirmer avant le {r.confirmDeadlineAt ? formatDayTime(r.confirmDeadlineAt) : "début du premier créneau"} ; sinon la demande est rouverte.
              </P>
              {can("unselect_response") ? <Button kind="secondary" color={colors.green} label="Changer d'avis" busy={mutation.isPending} onPress={() => run("/unselect")} /> : null}
            </Card>
          ) : null}
          {confirmedResponse && r.status === "confirmed" ? (
            <Card accent={colors.green}>
              <P style={{ fontWeight: "700" }}>Relais confirmé avec {confirmedResponse.pseudo}</P>
              <P small>Donnez l'adresse exacte et les consignes d'accès dans la conversation privée, jamais ailleurs.</P>
              <Button color={colors.green} label="Ouvrir la conversation" onPress={() => router.push(`/relais/${r.id}/conversation/${confirmedResponse.id}`)} />
              {can("declare_done") ? <Button color={colors.green} label="Le relais est réalisé" busy={mutation.isPending} onPress={() => run("/done")} /> : null}
              {can("report_absent") ? (
                <Button
                  kind="link"
                  color={colors.danger}
                  label="Le relais n'est pas venu"
                  onPress={async () => {
                    if (await confirmAction("Relais absent ?", "La demande sera annulée avec ce motif. Vous pourrez ensuite signaler le problème au service client.")) run("/absent");
                  }}
                />
              ) : !can("declare_done") ? (
                <P small muted>Vous pourrez déclarer le relais réalisé à partir du premier créneau.</P>
              ) : null}
            </Card>
          ) : null}

          <SectionLabel>
            Réponses{r.responses ? ` · ${r.responses.length}` : ""}
          </SectionLabel>
          {r.responses && r.responses.length === 0 ? (
            <Card>
              <P muted>Pas encore de réponse. Vous serez prévenu dès qu'un membre se propose.</P>
            </Card>
          ) : null}
          {r.responses?.map((x) => (
            <Card key={x.id}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text
                  style={{ color: colors.green, fontWeight: "700", fontSize: fonts.body, textDecorationLine: "underline" }}
                  accessibilityRole="link"
                  onPress={() => router.push(`/membre/${encodeURIComponent(x.pseudo)}`)}
                >
                  {x.pseudo}
                </Text>
                <ResponseBadge status={x.status} />
              </View>
              <TrustLine c={x.counters} />
              <P>« {x.message} »</P>
              <P small muted>
                {slotLabel(x.slotIds)}
                {x.needsReview ? " · demande modifiée depuis sa réponse" : ""}
              </P>
              <View style={{ flexDirection: "row", gap: space(1), flexWrap: "wrap" }}>
                <Button
                  kind="secondary"
                  color={colors.green}
                  label={`Écrire${x.conversation.unread ? ` · ${x.conversation.unread} non lu${x.conversation.unread > 1 ? "s" : ""}` : ""}`}
                  onPress={() => router.push(`/relais/${r.id}/conversation/${x.id}`)}
                />
                {can("select_response") && x.status === "sent" ? (
                  <Button
                    color={colors.green}
                    label="Retenir"
                    busy={mutation.isPending}
                    onPress={async () => {
                      if (await confirmAction(`Retenir ${x.pseudo} ?`, "Il aura 24 h pour confirmer (ou jusqu'au début du premier créneau). Les autres candidats ne sont prévenus qu'après sa confirmation."))
                        run("/select", { responseId: x.id });
                    }}
                  />
                ) : null}
              </View>
            </Card>
          ))}

          {can("cancel") ? (
            panel === "cancel" ? (
              <Card>
                <Field label="Motif de l'annulation" value={text} onChangeText={setText} help="Envoyé aux candidats. Moins de 24 h avant un relais confirmé, l'annulation est comptée sur votre profil (12 mois)." />
                <Button kind="danger" label="Annuler la demande" disabled={text.trim().length < 5} busy={mutation.isPending} onPress={() => run("/cancel", { reason: text.trim() })} />
              </Card>
            ) : (
              <Button kind="link" color={colors.danger} label="Annuler ma demande" onPress={() => open("cancel")} />
            )
          ) : null}
        </>
      ) : null}

      {/* ───── Côté candidat ───── */}
      {!r.initiator.isMe && r.me ? (
        <Card accent={colors.green}>
          <SectionLabel>Ma réponse</SectionLabel>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <P>« {r.me.message} »</P>
            <ResponseBadge status={r.me.status} />
          </View>
          <P small muted>{slotLabel(r.me.slotIds)}</P>
          {r.me.needsReview ? <P small style={{ color: colors.danger }}>La demande a changé depuis votre réponse : vérifiez qu'elle vous convient toujours.</P> : null}
          {r.me.status === "selected" && can("confirm") ? (
            <View style={{ gap: space(1) }}>
              <P style={{ fontWeight: "700" }}>Vous êtes retenu. Confirmez avant le {r.confirmDeadlineAt ? formatDayTime(r.confirmDeadlineAt) : "début du premier créneau"}.</P>
              <Button color={colors.green} label="Je confirme le relais" busy={mutation.isPending} onPress={() => run("/confirm")} />
              <Button kind="secondary" color={colors.green} label="Je ne peux plus" busy={mutation.isPending} onPress={() => run("/decline")} />
            </View>
          ) : null}
          {r.me.status === "confirmed" && r.status === "confirmed" ? <P>Relais confirmé. L'adresse et les consignes vous seront données dans la conversation.</P> : null}
          <Button
            kind="secondary"
            color={colors.green}
            label={`Conversation avec ${r.initiator.pseudo}${r.me.conversation.unread ? ` · ${r.me.conversation.unread} non lu${r.me.conversation.unread > 1 ? "s" : ""}` : ""}`}
            onPress={() => router.push(`/relais/${r.id}/conversation/${r.me!.responseId}`)}
          />
          {can("edit_response") ? <Button kind="link" color={colors.green} label="Modifier ma réponse" onPress={() => open("edit_response", r.me!.message, r.me!.slotIds)} /> : null}
          {can("withdraw_response") ? (
            <Button
              kind="link"
              color={colors.danger}
              label="Retirer ma réponse"
              onPress={async () => {
                if (await confirmAction("Retirer votre réponse ?", "Vous pourrez répondre de nouveau tant que la demande est ouverte.")) run("/withdraw");
              }}
            />
          ) : null}
          {can("back_out") ? <Button kind="link" color={colors.danger} label="Me désister" onPress={() => open("back_out")} /> : null}
          {can("contest") ? <Button kind="link" color={colors.danger} label="Contester « réalisé »" onPress={() => open("contest")} /> : null}
          {r.contested ? <P small muted>Contestation transmise au service client.</P> : null}
        </Card>
      ) : null}

      {panel === "back_out" || panel === "contest" ? (
        <Card>
          <Field
            label={panel === "back_out" ? "Motif du désistement" : "Motif de la contestation"}
            value={text}
            onChangeText={setText}
            help={
              panel === "back_out"
                ? "Envoyé à l'initiateur. Moins de 24 h avant le premier créneau, le désistement est compté sur votre profil (12 mois), sans autre sanction."
                : "Transmis au service client, qui reviendra vers vous."
            }
          />
          <Button
            kind="danger"
            label={panel === "back_out" ? "Me désister" : "Contester"}
            disabled={text.trim().length < 5}
            busy={mutation.isPending}
            onPress={() => run(panel === "back_out" ? "/back-out" : "/contest", { reason: text.trim() })}
          />
        </Card>
      ) : null}

      {can("respond") && panel !== "respond" ? <Button color={colors.green} label="Proposer d'être le relais" onPress={() => open("respond", "", null)} /> : null}

      {panel === "respond" || panel === "edit_response" ? (
        <Card accent={colors.green}>
          <Field label="Votre message" multiline value={text} onChangeText={setText} placeholder="J'habite à 5 minutes, j'ai l'habitude des chevaux au pré." help="10 à 500 caractères. Seul l'initiateur le lit." />
          {r.slots.length > 1 ? (
            <View style={{ gap: 4 }}>
              <P small style={{ fontWeight: "600" }}>Créneaux où vous êtes disponible</P>
              {r.slots.map((s) => {
                const on = picked === null || picked.includes(s.id);
                return (
                  <Pressable
                    key={s.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    style={{ minHeight: 40, justifyContent: "center" }}
                    onPress={() => {
                      const current = picked ?? r.slots.map((x) => x.id);
                      const next = on ? current.filter((x) => x !== s.id) : [...current, s.id];
                      setPicked(next.length === r.slots.length ? null : next);
                    }}
                  >
                    <Text style={{ color: colors.ink, fontSize: fonts.body }}>
                      {on ? "☑ " : "☐ "}
                      {formatSlot(s.startsAt, s.endsAt)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {error ? <ErrorText>{error}</ErrorText> : null}
          <Button
            color={colors.green}
            label={panel === "respond" ? "Envoyer ma réponse" : "Enregistrer"}
            disabled={text.trim().length < 10 || (picked !== null && picked.length === 0)}
            busy={mutation.isPending}
            onPress={() =>
              panel === "respond"
                ? run("/responses", { message: text.trim(), ...(picked ? { slotIds: picked } : {}) })
                : run("/responses/mine", { message: text.trim(), ...(picked ? { slotIds: picked } : {}) }, "PUT")
            }
          />
        </Card>
      ) : null}

      {error && panel !== "respond" && panel !== "edit_response" ? <ErrorText>{error}</ErrorText> : null}
      <ReviewPrompt interactionId={r.id} color={colors.green} />
      {!r.initiator.isMe ? <ReportPost postId={r.id} /> : null}
      <P small muted>
        Entraide entre membres : l'app ne propose ni rémunération ni contrepartie, et n'en garantit aucune. Les soins vétérinaires, injections, transports et la monte sont exclus.
      </P>
    </ScrollView>
  );
}
