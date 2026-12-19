import { ReportPost } from "../../../components/report-post";
import { ReviewPrompt } from "../../../components/review-prompt";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Image, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { Text } from "../../../components/text";
import * as ImagePicker from "expo-image-picker";
import {
  FOAL_CANCEL_REASONS,
  FOAL_CANCEL_REASON_LABELS,
  FOAL_KIND_LABELS,
  FOAL_MAX_PHOTOS,
  FOAL_SEX_LABELS,
  FOAL_SIZE_LABELS,
  FOAL_TRAVEL_LABELS,
  FOAL_TRISTATE_LABELS,
  type FoalAction,
  type FoalCancelReason,
} from "@equideos/shared";
import { foalHeadline } from "../../../components/foal-card";
import { TrustLine } from "../../../components/trust-counters";
import { Button, Card, ErrorState, ErrorText, Field, FoalResponseBadge, FoalStatusBadge, Loading, P, SectionLabel, Title, UrgentBadge } from "../../../components/ui";
import { api, apiUrl, ApiError } from "../../../lib/api";
import { confirmAction } from "../../../lib/confirm";
import { colors, fonts, space } from "../../../lib/theme";
import { formatDayTime } from "../../../lib/time";
import type { FoalView } from "../../../lib/types";

type Panel = null | "respond" | "edit_response" | "edit" | "cancel";
const toFr = (iso: string) => iso.split("-").reverse().join("/");

/** Fiche d'une annonce Adopt my foal : les boutons affichés sont exactement ceux de `allowedActions`, calculés par le serveur. */
export default function FicheFoal() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["foal-item", id], queryFn: () => api<FoalView>(`/v1/foals/${id}`) });
  const [panel, setPanel] = useState<Panel>(null);
  const [text, setText] = useState("");
  const [cancelReason, setCancelReason] = useState<FoalCancelReason>("found_elsewhere");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (m: { path: string; body?: unknown; method?: "POST" | "PUT" | "PATCH" | "DELETE" }) => api<FoalView>(`/v1/foals/${id}${m.path}`, { method: m.method ?? "POST", body: m.body }),
    onSuccess: async (data) => {
      qc.setQueryData(["foal-item", id], data);
      setPanel(null);
      setText("");
      setError(null);
      await qc.invalidateQueries({ queryKey: ["foals"] });
      await qc.invalidateQueries({ queryKey: ["map"] });
      await qc.invalidateQueries({ queryKey: ["foal-conversations"] });
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Action impossible."),
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data)
    return (
      <View style={{ padding: space(2) }}>
        <ErrorState message={(q.error as Error)?.message ?? "Annonce introuvable."} onRetry={() => void q.refetch()} />
      </View>
    );
  const f = q.data;
  const can = (a: FoalAction) => f.allowedActions.includes(a);
  const run = (path: string, body?: unknown, method?: "POST" | "PUT" | "PATCH" | "DELETE") => mutation.mutate({ path, body, method });
  const open = (p: Panel, initial = "") => {
    setPanel(p);
    setText(initial);
    setError(null);
  };
  const isOrphan = f.kind === "orphan";
  const proposed = f.responses?.find((r) => r.status === "proposed") ?? null;
  const matched = f.responses?.find((r) => r.status === "matched") ?? null;
  const canAddPhoto = f.initiator.isMe && f.status === "open" && f.photos.length < FOAL_MAX_PHOTOS;
  const addPhoto = async () => {
    setError(null);
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85, allowsMultipleSelection: false });
    const asset = picked.canceled ? null : picked.assets[0];
    if (!asset) return;
    try {
      const blob = await (await fetch(asset.uri)).blob();
      const data = await api<FoalView>(`/v1/foals/${id}/photos`, { method: "POST", raw: { body: blob, type: asset.mimeType ?? (blob.type || "image/jpeg") } });
      qc.setQueryData(["foal-item", id], data);
      await qc.invalidateQueries({ queryKey: ["foals"] });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Envoi de la photo impossible.");
    }
  };
  const facts: string[] = isOrphan
    ? [
        `${FOAL_SEX_LABELS[f.sex ?? "male"]}, né${f.sex === "female" ? "e" : ""} le ${toFr(f.eventDate)}`,
        FOAL_SIZE_LABELS[f.size],
        f.breed ?? "",
        `Colostrum reçu : ${FOAL_TRISTATE_LABELS[f.colostrum ?? "unknown"].toLowerCase()}`,
        f.feeding ? `Alimentation : ${f.feeding}` : "",
        f.vetFollowed ? "Suivi par un vétérinaire (déclaré)" : "",
      ]
    : [
        `Jument de ${f.mareAge} ans en lactation, perte du poulain le ${toFr(f.eventDate)}`,
        FOAL_SIZE_LABELS[f.size],
        f.breed ?? "",
        `A déjà élevé un poulain : ${FOAL_TRISTATE_LABELS[f.nursedBefore ?? "unknown"].toLowerCase()}`,
        [f.vaccinated ? "vaccins à jour" : "", f.dewormed ? "vermifugée" : ""].filter(Boolean).join(", ") ? `Déclaré : ${[f.vaccinated ? "vaccins à jour" : "", f.dewormed ? "vermifugée" : ""].filter(Boolean).join(", ")}` : "",
      ];

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: space(2), gap: space(2), maxWidth: 720, width: "100%", alignSelf: "center" }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}
    >
      <View style={{ gap: 4 }}>
        <P small style={{ color: colors.tealText, fontWeight: "700" }}>Adopt my foal · {FOAL_KIND_LABELS[f.kind]}</P>
        <Title>{foalHeadline(f)}</Title>
        <P muted>
          {f.commune}
          {f.distanceKm !== null && !f.initiator.isMe ? ` · à ${f.distanceKm} km` : ""}
        </P>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <FoalStatusBadge status={f.status} proposal={!!proposed || f.me?.status === "proposed"} />
          {isOrphan && f.status === "open" ? <UrgentBadge /> : null}
        </View>
        <P muted>
          {f.initiator.isMe ? "Votre annonce" : "Publiée par "}
          {!f.initiator.isMe ? (
            <Text style={{ color: colors.tealText, fontWeight: "700", textDecorationLine: "underline" }} accessibilityRole="link" onPress={() => router.push(`/membre/${encodeURIComponent(f.initiator.pseudo)}`)}>
              {f.initiator.pseudo}
            </Text>
          ) : null}
          {!f.initiator.isMe && f.initiator.professional ? " · Professionnel" : ""}
        </P>
        {!f.initiator.isMe ? <TrustLine c={f.initiator.counters} /> : null}
      </View>

      {f.status === "removed" && f.closeNote ? (
        <Card>
          <P>Retirée par le service client. Motif : {f.closeNote}</P>
        </Card>
      ) : null}
      {f.status === "matched" ? (
        <Card accent={colors.teal}>
          <P style={{ fontWeight: "700" }}>Mise en relation faite{f.matchedAt ? ` le ${formatDayTime(f.matchedAt)}` : ""}.</P>
          <P>La suite se passe dans la conversation privée. Contrat de prêt, transport, vétérinaire et papiers se règlent entre vous.</P>
          {matched ? <Button color={colors.teal} label={`Conversation avec ${matched.pseudo}`} onPress={() => router.push(`/adopt/${f.id}/conversation/${matched.id}`)} /> : null}
        </Card>
      ) : null}

      {f.photos.length ? (
        <ScrollView horizontal contentContainerStyle={{ gap: space(1) }} accessibilityLabel={`${f.photos.length} photo${f.photos.length > 1 ? "s" : ""}`}>
          {f.photos.map((p, i) => (
            <View key={p.id} style={{ gap: 4 }}>
              <Image
                source={{ uri: apiUrl(p.url) }}
                accessibilityLabel={`Photo ${i + 1}`}
                style={{ width: 240, height: Math.round((240 * p.height) / p.width), maxHeight: 320, borderRadius: 12, backgroundColor: colors.border }}
                resizeMode="cover"
              />
              {f.initiator.isMe && f.status === "open" ? (
                <Button kind="link" color={colors.danger} label="Retirer" busy={mutation.isPending} onPress={() => run(`/photos/${p.id}`, undefined, "DELETE")} />
              ) : null}
            </View>
          ))}
        </ScrollView>
      ) : null}
      {canAddPhoto ? (
        <View style={{ gap: 4 }}>
          <Button kind="secondary" color={colors.teal} label={`Ajouter une photo (${f.photos.length}/${FOAL_MAX_PHOTOS})`} onPress={() => void addPhoto()} />
          <P small muted>Position et informations de l'appareil sont retirées. Les photos sont effacées dès que l'annonce est close.</P>
        </View>
      ) : null}

      <Card accent={colors.teal}>
        <SectionLabel>L'annonce</SectionLabel>
        {facts.filter(Boolean).map((x) => (
          <P key={x} small>
            {x}
          </P>
        ))}
        <P>{f.description}</P>
        <P small>
          {FOAL_TRAVEL_LABELS[f.kind][f.travel]} · {f.maxDistanceKm} km au plus
        </P>
        {f.status === "open" ? <P small muted>En ligne jusqu'au {formatDayTime(f.deadlineAt)}</P> : null}
        {can("edit") && panel !== "edit" ? <Button kind="link" color={colors.teal} label="Modifier la description" onPress={() => open("edit", f.description)} /> : null}
        {panel === "edit" ? (
          <View style={{ gap: space(1) }}>
            <Field label="Description" multiline maxLength={500} value={text} onChangeText={setText} />
            {error ? <ErrorText>{error}</ErrorText> : null}
            <Button color={colors.teal} label="Enregistrer" disabled={text.trim().length < 20} busy={mutation.isPending} onPress={() => run("", { description: text.trim() }, "PATCH")} />
          </View>
        ) : null}
      </Card>

      {/* ───── Côté auteur de l'annonce ───── */}
      {f.initiator.isMe ? (
        <>
          {f.status === "open" ? (
            <Card accent={colors.teal}>
              {proposed ? (
                <P>
                  Mise en relation proposée à {proposed.pseudo}
                  {proposed.proposalDeadline ? `, réponse attendue avant ${formatDayTime(proposed.proposalDeadline)}` : ""}. Les autres réponses restent en secours.
                </P>
              ) : (
                <P>Échangez avec les membres qui répondent, puis proposez la mise en relation à celui qui convient. Il a 12 heures pour l'accepter.</P>
              )}
              {can("cancel_proposal") ? <Button kind="link" color={colors.teal} label="Annuler la proposition" busy={mutation.isPending} onPress={() => run("/cancel-proposal")} /> : null}
              {can("extend") ? (
                <Button
                  kind="secondary"
                  color={colors.teal}
                  label="Prolonger de 72 heures"
                  busy={mutation.isPending}
                  onPress={() => run("/extend")}
                />
              ) : null}
            </Card>
          ) : null}

          <SectionLabel>Réponses{f.responses ? ` · ${f.responses.length}` : ""}</SectionLabel>
          {f.status === "open" && f.responses && f.responses.length === 0 ? (
            <Card>
              <P muted>Pas encore de réponse. Vous serez prévenu dès qu'un membre répond.</P>
            </Card>
          ) : null}
          {f.responses?.map((x) => (
            <Card key={x.id} accent={x.status === "proposed" || x.status === "matched" ? colors.teal : undefined}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text
                  style={{ color: colors.tealText, fontWeight: "700", fontSize: fonts.body, textDecorationLine: "underline" }}
                  accessibilityRole="link"
                  onPress={() => router.push(`/membre/${encodeURIComponent(x.pseudo)}`)}
                >
                  {x.pseudo}
                </Text>
                <FoalResponseBadge status={x.status} />
              </View>
              <TrustLine c={x.counters} />
              <P>« {x.message} »</P>
              <View style={{ flexDirection: "row", gap: space(1), flexWrap: "wrap" }}>
                <Button
                  kind="secondary"
                  color={colors.teal}
                  label={`Écrire${x.conversation.unread ? ` · ${x.conversation.unread} non lu${x.conversation.unread > 1 ? "s" : ""}` : ""}`}
                  onPress={() => router.push(`/adopt/${f.id}/conversation/${x.id}`)}
                />
                {x.status === "sent" && can("propose") ? (
                  <Button
                    color={colors.teal}
                    label="Proposer la mise en relation"
                    busy={mutation.isPending}
                    onPress={async () => {
                      if (await confirmAction(`Proposer la mise en relation à ${x.pseudo} ?`, "S'il accepte sous 12 heures, l'annonce est close et vous poursuivez dans la conversation privée."))
                        run("/propose", { responseId: x.id });
                    }}
                  />
                ) : null}
              </View>
            </Card>
          ))}

          {can("cancel") ? (
            panel === "cancel" ? (
              <Card>
                <SectionLabel>Motif de l'annulation</SectionLabel>
                {FOAL_CANCEL_REASONS.map((r) => (
                  <Pressable key={r} accessibilityRole="radio" accessibilityState={{ checked: cancelReason === r }} onPress={() => setCancelReason(r)} style={{ minHeight: 40, justifyContent: "center" }}>
                    <Text style={{ color: colors.ink, fontWeight: cancelReason === r ? "700" : "400" }}>
                      {cancelReason === r ? "● " : "○ "}
                      {FOAL_CANCEL_REASON_LABELS[r]}
                    </Text>
                  </Pressable>
                ))}
                {cancelReason === "other" ? <Field label="Précision (facultatif)" value={text} onChangeText={setText} maxLength={300} /> : null}
                <P small muted>Les membres qui ont répondu reçoivent un message neutre.</P>
                <Button kind="danger" label="Annuler l'annonce" busy={mutation.isPending} onPress={() => run("/cancel", { reason: cancelReason, note: text.trim() || undefined })} />
              </Card>
            ) : (
              <Button kind="link" color={colors.danger} label="Annuler mon annonce" onPress={() => open("cancel")} />
            )
          ) : null}
          {can("republish") ? <Button color={colors.teal} label="Republier" onPress={() => router.push(`/adopt/nouvelle?from=${f.id}`)} /> : null}
        </>
      ) : null}

      {/* ───── Côté répondant ───── */}
      {!f.initiator.isMe && f.me ? (
        <Card accent={colors.teal}>
          <SectionLabel>Ma réponse</SectionLabel>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <P style={{ flex: 1 }}>« {f.me.message} »</P>
            <FoalResponseBadge status={f.me.status} />
          </View>
          {f.me.status === "proposed" ? (
            <>
              <P style={{ fontWeight: "700" }}>
                {f.initiator.pseudo} vous propose la mise en relation{f.me.proposalDeadline ? `. Répondez avant ${formatDayTime(f.me.proposalDeadline)}` : ""}.
              </P>
              <View style={{ flexDirection: "row", gap: space(1), flexWrap: "wrap" }}>
                {can("accept_proposal") ? (
                  <Button
                    color={colors.teal}
                    label="Accepter"
                    busy={mutation.isPending}
                    onPress={async () => {
                      if (await confirmAction("Accepter la mise en relation ?", "L'annonce sera close. Vous poursuivrez à deux dans la conversation privée.")) run("/accept");
                    }}
                  />
                ) : null}
                {can("decline_proposal") ? <Button kind="secondary" color={colors.teal} label="Décliner" busy={mutation.isPending} onPress={() => run("/decline")} /> : null}
              </View>
            </>
          ) : null}
          <Button
            kind="secondary"
            color={colors.teal}
            label={`Conversation avec ${f.initiator.pseudo}${f.me.conversation.unread ? ` · ${f.me.conversation.unread} non lu${f.me.conversation.unread > 1 ? "s" : ""}` : ""}`}
            onPress={() => router.push(`/adopt/${f.id}/conversation/${f.me!.responseId}`)}
          />
          {can("edit_response") ? <Button kind="link" color={colors.teal} label="Modifier ma réponse" onPress={() => open("edit_response", f.me!.message)} /> : null}
          {can("withdraw_response") ? (
            <Button
              kind="link"
              color={colors.danger}
              label="Retirer ma réponse"
              onPress={async () => {
                if (await confirmAction("Retirer votre réponse ?", "Vous pourrez répondre de nouveau tant que l'annonce est en ligne.")) run("/withdraw");
              }}
            />
          ) : null}
        </Card>
      ) : null}

      {can("respond") && panel !== "respond" ? <Button color={colors.teal} label={isOrphan ? "Ma jument peut l'élever" : "J'ai un poulain orphelin"} onPress={() => open("respond")} /> : null}

      {panel === "respond" || panel === "edit_response" ? (
        <Card accent={colors.teal}>
          <Field
            label="Votre message"
            multiline
            value={text}
            onChangeText={setText}
            placeholder={isOrphan ? "Ma jument a perdu son poulain hier, elle a du lait. Je suis à 30 km." : "Mon poulain orphelin a 3 jours, je peux venir avec lui."}
            help="10 à 500 caractères. Seul l'auteur de l'annonce le lit."
          />
          {error ? <ErrorText>{error}</ErrorText> : null}
          <Button
            color={colors.teal}
            label={panel === "respond" ? "Envoyer ma réponse" : "Enregistrer"}
            disabled={text.trim().length < 10}
            busy={mutation.isPending}
            onPress={() => (panel === "respond" ? run("/responses", { message: text.trim() }) : run("/responses/mine", { message: text.trim() }, "PUT"))}
          />
        </Card>
      ) : null}

      {error && !panel ? <ErrorText>{error}</ErrorText> : null}
      <ReviewPrompt interactionId={f.id} color={colors.teal} />
      {!f.initiator.isMe ? <ReportPost postId={f.id} /> : null}
      <P small muted>
        Adopt my foal met en relation, sans vente ni paiement. En cas de souci de santé du poulain ou de la jument, appelez votre vétérinaire. Signalez toute annonce suspecte au service client.
      </P>
    </ScrollView>
  );
}
