import { ReportPost } from "../../../components/report-post";
import { ReviewPrompt } from "../../../components/review-prompt";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Image, Pressable, RefreshControl, ScrollView, View } from "react-native";
import { Text } from "../../../components/text";
import * as ImagePicker from "expo-image-picker";
import {
  HELP_CANCEL_REASONS,
  HELP_CANCEL_REASON_LABELS,
  HELP_CATEGORY_RULES,
  HELP_KIND_LABELS,
  HELP_MAX_DAYS,
  HELP_MAX_PHOTOS,
  addDaysYmd,
  formatQuantity,
  type HelpAction,
  type HelpCancelReason,
} from "@equideos/shared";
import { TrustLine } from "../../../components/trust-counters";
import { Button, Card, ErrorState, ErrorText, Field, HelpResponseBadge, HelpStatusBadge, Loading, P, SectionLabel, Title, UrgentBadge } from "../../../components/ui";
import { api, apiUrl, ApiError } from "../../../lib/api";
import { confirmAction } from "../../../lib/confirm";
import { colors, fonts, space } from "../../../lib/theme";
import type { HelpView } from "../../../lib/types";

type Panel = null | "respond" | "edit_response" | "edit" | "extend" | "cancel";
const toIso = (fr: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(fr.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const toFr = (iso: string) => iso.split("-").reverse().join("/");

/** Fiche d'une annonce de dépannage : les boutons affichés sont exactement ceux de `allowedActions`, calculés par le serveur. */
export default function FicheDepannage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["help-item", id], queryFn: () => api<HelpView>(`/v1/help/${id}`) });
  const [panel, setPanel] = useState<Panel>(null);
  const [text, setText] = useState("");
  const [qty, setQty] = useState("");
  const [cancelReason, setCancelReason] = useState<HelpCancelReason>("no_longer_needed");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (m: { path: string; body?: unknown; method?: "POST" | "PUT" | "PATCH" | "DELETE" }) => api<HelpView>(`/v1/help/${id}${m.path}`, { method: m.method ?? "POST", body: m.body }),
    onSuccess: async (data) => {
      qc.setQueryData(["help-item", id], data);
      setPanel(null);
      setText("");
      setQty("");
      setError(null);
      await qc.invalidateQueries({ queryKey: ["help"] });
      await qc.invalidateQueries({ queryKey: ["map"] });
      await qc.invalidateQueries({ queryKey: ["help-conversations"] });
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
  const h = q.data;
  const can = (a: HelpAction) => h.allowedActions.includes(a);
  const run = (path: string, body?: unknown, method?: "POST" | "PUT" | "PATCH" | "DELETE") => mutation.mutate({ path, body, method });
  const open = (p: Panel, initialText = "", initialQty = "") => {
    setPanel(p);
    setText(initialText);
    setQty(initialQty);
    setError(null);
  };
  const qtyNum = qty ? Number(qty.replace(",", ".")) : undefined;
  const qtyOk = qtyNum === undefined || qtyNum > 0;
  const unitWord = formatQuantity(2, h.unit).replace(/^2 /, "");
  const isOffer = h.kind === "offer";
  const retained = h.responses?.filter((r) => r.status === "retained") ?? [];
  const canAddPhoto = h.initiator.isMe && isOffer && h.status !== "closed" && h.photos.length < HELP_MAX_PHOTOS;
  const addPhoto = async () => {
    setError(null);
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85, allowsMultipleSelection: false });
    const asset = picked.canceled ? null : picked.assets[0];
    if (!asset) return;
    try {
      const blob = await (await fetch(asset.uri)).blob();
      const data = await api<HelpView>(`/v1/help/${id}/photos`, { method: "POST", raw: { body: blob, type: asset.mimeType ?? (blob.type || "image/jpeg") } });
      qc.setQueryData(["help-item", id], data);
      await qc.invalidateQueries({ queryKey: ["help"] });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Envoi de la photo impossible.");
    }
  };
  const extendMax = (() => {
    const fromPub = addDaysYmd((h.publishedAt ?? new Date().toISOString()).slice(0, 10), HELP_MAX_DAYS);
    return h.dlc && addDaysYmd(h.dlc, -1) < fromPub ? addDaysYmd(h.dlc, -1) : fromPub;
  })();

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: space(2), gap: space(2), maxWidth: 720, width: "100%", alignSelf: "center" }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}
    >
      <View style={{ gap: 4 }}>
        <P small style={{ color: colors.blue, fontWeight: "700" }}>
          {HELP_KIND_LABELS[h.kind]} · {HELP_CATEGORY_RULES[h.category].label}
        </P>
        <Title>{h.product}</Title>
        <P muted>
          {formatQuantity(h.quantity, h.unit)} · {h.commune}
          {h.distanceKm !== null && !h.initiator.isMe ? ` · à ${h.distanceKm} km` : ""}
        </P>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <HelpStatusBadge status={h.status} closeReason={h.closeReason} exchange={h.exchangeInProgress} />
          {h.urgent ? <UrgentBadge /> : null}
        </View>
        <P muted>
          {h.initiator.isMe ? "Votre annonce" : isOffer ? "Proposé par " : "Demandé par "}
          {!h.initiator.isMe ? (
            <Text style={{ color: colors.blue, fontWeight: "700", textDecorationLine: "underline" }} accessibilityRole="link" onPress={() => router.push(`/membre/${encodeURIComponent(h.initiator.pseudo)}`)}>
              {h.initiator.pseudo}
            </Text>
          ) : null}
          {!h.initiator.isMe && h.initiator.professional ? " · Professionnel" : ""}
        </P>
        {!h.initiator.isMe ? <TrustLine c={h.initiator.counters} /> : null}
      </View>

      {h.underReview ? (
        <Card accent={colors.blue}>
          <P>
            {h.status === "pending_review"
              ? "En attente de vérification par le service client (sous 2 jours ouvrés). Elle n'est pas encore visible des autres membres."
              : "Le service client va relire cette annonce. Elle reste visible en attendant."}
          </P>
        </Card>
      ) : null}
      {h.status === "closed" && h.closeReason === "removed" && h.closeNote ? (
        <Card>
          <P>Retirée par le service client. Motif : {h.closeNote}</P>
        </Card>
      ) : null}

      {h.photos.length ? (
        <ScrollView horizontal contentContainerStyle={{ gap: space(1) }} accessibilityLabel={`${h.photos.length} photo${h.photos.length > 1 ? "s" : ""}`}>
          {h.photos.map((p, i) => (
            <View key={p.id} style={{ gap: 4 }}>
              <Image
                source={{ uri: apiUrl(p.url) }}
                accessibilityLabel={`Photo ${i + 1} de ${h.product}`}
                style={{ width: 240, height: Math.round((240 * p.height) / p.width), maxHeight: 320, borderRadius: 12, backgroundColor: colors.border }}
                resizeMode="cover"
              />
              {h.initiator.isMe && h.status !== "closed" ? (
                <Button kind="link" color={colors.danger} label="Retirer" busy={mutation.isPending} onPress={() => run(`/photos/${p.id}`, undefined, "DELETE")} />
              ) : null}
            </View>
          ))}
        </ScrollView>
      ) : null}
      {canAddPhoto ? (
        <View style={{ gap: 4 }}>
          <Button kind="secondary" color={colors.blue} label={`Ajouter une photo (${h.photos.length}/${HELP_MAX_PHOTOS})`} onPress={() => void addPhoto()} />
          <P small muted>Position et informations de l'appareil sont retirées. Les photos sont effacées dès que l'offre est fermée.</P>
        </View>
      ) : null}

      <Card accent={colors.blue}>
        <SectionLabel>L'annonce</SectionLabel>
        {h.description ? <P>{h.description}</P> : <P muted>Pas de description.</P>}
        {h.dlc ? <P small>Date limite de consommation : {toFr(h.dlc)}</P> : null}
        {h.sealed ? <P small>Emballage d'origine fermé</P> : null}
        {h.status !== "closed" ? (
          <P small muted>
            Visible jusqu'au {toFr(h.deadlineDay)}
            {h.extended ? " (prolongée)" : ""}
          </P>
        ) : null}
        {can("edit") ? <Button kind="link" color={colors.blue} label="Modifier" onPress={() => open("edit", h.description ?? "", String(h.quantity).replace(".", ","))} /> : null}
        {panel === "edit" ? (
          <View style={{ gap: space(1) }}>
            <Field label={`Quantité (${unitWord})`} keyboardType="decimal-pad" value={qty} onChangeText={setQty} />
            <Field label="Description" multiline maxLength={500} value={text} onChangeText={setText} />
            {error ? <ErrorText>{error}</ErrorText> : null}
            <Button color={colors.blue} label="Enregistrer" disabled={!qtyNum || !qtyOk} busy={mutation.isPending} onPress={() => run("", { quantity: qtyNum, description: text.trim() }, "PATCH")} />
          </View>
        ) : null}
      </Card>

      {/* ───── Côté initiateur ───── */}
      {h.initiator.isMe ? (
        <>
          {h.status === "open" ? (
            <Card accent={colors.blue}>
              {retained.length ? (
                <P>
                  Échange en cours avec {retained.map((r) => r.pseudo).join(", ")}. L'annonce reste ouverte et accepte d'autres réponses en secours.
                </P>
              ) : (
                <P>{isOffer ? "Retenez une ou plusieurs réponses pour partager votre offre." : "Retenez la réponse qui vous convient, puis convenez de la remise."}</P>
              )}
              {can("resolve") ? (
                <Button
                  color={colors.blue}
                  label="C'est réglé"
                  busy={mutation.isPending}
                  onPress={async () => {
                    const msg = retained.length
                      ? "L'annonce sera fermée comme résolue. Les autres répondants reçoivent un message neutre."
                      : "Aucune réponse n'est retenue : l'annonce sera fermée « résolue hors application ».";
                    if (await confirmAction("Marquer l'annonce résolue ?", msg)) run("/resolve");
                  }}
                />
              ) : null}
              {can("extend") && panel !== "extend" ? <Button kind="secondary" color={colors.blue} label="Prolonger (une fois)" onPress={() => open("extend", toFr(addDaysYmd(h.deadlineDay, 7) < extendMax ? addDaysYmd(h.deadlineDay, 7) : extendMax))} /> : null}
              {panel === "extend" ? (
                <View style={{ gap: space(1) }}>
                  <Field label="Nouvelle échéance" placeholder="JJ/MM/AAAA" value={text} onChangeText={setText} help={`Au plus tard le ${toFr(extendMax)}.`} />
                  {error ? <ErrorText>{error}</ErrorText> : null}
                  <Button color={colors.blue} label="Prolonger" disabled={!toIso(text)} busy={mutation.isPending} onPress={() => run("/extend", { deadline: toIso(text) })} />
                </View>
              ) : null}
            </Card>
          ) : null}

          {h.status !== "pending_review" ? (
            <SectionLabel>
              Réponses{h.responses ? ` · ${h.responses.length}` : ""}
            </SectionLabel>
          ) : null}
          {h.status === "open" && h.responses && h.responses.length === 0 ? (
            <Card>
              <P muted>Pas encore de réponse. Vous serez prévenu dès qu'un membre répond.</P>
            </Card>
          ) : null}
          {h.responses?.map((x) => (
            <Card key={x.id} accent={x.status === "retained" ? colors.blue : undefined}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text
                  style={{ color: colors.blue, fontWeight: "700", fontSize: fonts.body, textDecorationLine: "underline" }}
                  accessibilityRole="link"
                  onPress={() => router.push(`/membre/${encodeURIComponent(x.pseudo)}`)}
                >
                  {x.pseudo}
                </Text>
                <HelpResponseBadge status={x.status} />
              </View>
              <TrustLine c={x.counters} />
              <P>« {x.message} »</P>
              {x.quantity ? <P small muted>{isOffer ? "Souhaite" : "Propose"} : {formatQuantity(x.quantity, h.unit)}</P> : null}
              <View style={{ flexDirection: "row", gap: space(1), flexWrap: "wrap" }}>
                <Button
                  kind="secondary"
                  color={colors.blue}
                  label={`Écrire${x.conversation.unread ? ` · ${x.conversation.unread} non lu${x.conversation.unread > 1 ? "s" : ""}` : ""}`}
                  onPress={() => router.push(`/depanner/${h.id}/conversation/${x.id}`)}
                />
                {x.status === "sent" && can("retain_response") ? <Button color={colors.blue} label="Retenir" busy={mutation.isPending} onPress={() => run("/retain", { responseId: x.id })} /> : null}
                {x.status === "retained" && can("unretain_response") ? (
                  <Button kind="link" color={colors.blue} label="Lever la sélection" busy={mutation.isPending} onPress={() => run("/unretain", { responseId: x.id })} />
                ) : null}
              </View>
            </Card>
          ))}
          {h.kind === "request" && h.status === "open" && retained.length > 0 ? (
            <P small muted>Une demande retient une réponse à la fois : levez la sélection si l'échange n'aboutit pas.</P>
          ) : null}

          {can("cancel") ? (
            panel === "cancel" ? (
              <Card>
                <SectionLabel>Motif de l'annulation</SectionLabel>
                {HELP_CANCEL_REASONS.map((r) => (
                  <Pressable key={r} accessibilityRole="radio" accessibilityState={{ checked: cancelReason === r }} onPress={() => setCancelReason(r)} style={{ minHeight: 40, justifyContent: "center" }}>
                    <Text style={{ color: colors.ink, fontWeight: cancelReason === r ? "700" : "400" }}>
                      {cancelReason === r ? "● " : "○ "}
                      {HELP_CANCEL_REASON_LABELS[r]}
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
          {can("republish") ? <Button color={colors.blue} label="Republier" onPress={() => router.push(`/depanner/nouvelle?from=${h.id}`)} /> : null}
        </>
      ) : null}

      {/* ───── Côté répondant ───── */}
      {!h.initiator.isMe && h.me ? (
        <Card accent={colors.blue}>
          <SectionLabel>Ma réponse</SectionLabel>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <P style={{ flex: 1 }}>« {h.me.message} »</P>
            <HelpResponseBadge status={h.me.status} />
          </View>
          {h.me.quantity ? <P small muted>{formatQuantity(h.me.quantity, h.unit)}</P> : null}
          {h.me.status === "retained" ? <P style={{ fontWeight: "700" }}>Votre réponse est retenue : convenez de la remise dans la conversation.</P> : null}
          <Button
            kind="secondary"
            color={colors.blue}
            label={`Conversation avec ${h.initiator.pseudo}${h.me.conversation.unread ? ` · ${h.me.conversation.unread} non lu${h.me.conversation.unread > 1 ? "s" : ""}` : ""}`}
            onPress={() => router.push(`/depanner/${h.id}/conversation/${h.me!.responseId}`)}
          />
          {can("edit_response") ? (
            <Button kind="link" color={colors.blue} label="Modifier ma réponse" onPress={() => open("edit_response", h.me!.message, h.me!.quantity ? String(h.me!.quantity).replace(".", ",") : "")} />
          ) : null}
          {can("withdraw_response") ? (
            <Button
              kind="link"
              color={colors.danger}
              label="Retirer ma réponse"
              onPress={async () => {
                if (await confirmAction("Retirer votre réponse ?", "Vous pourrez répondre de nouveau tant que l'annonce est ouverte.")) run("/withdraw");
              }}
            />
          ) : null}
        </Card>
      ) : null}

      {can("respond") && panel !== "respond" ? <Button color={colors.blue} label={isOffer ? "Ça m'intéresse" : "Je peux dépanner"} onPress={() => open("respond")} /> : null}

      {panel === "respond" || panel === "edit_response" ? (
        <Card accent={colors.blue}>
          <Field
            label="Votre message"
            multiline
            value={text}
            onChangeText={setText}
            placeholder={isOffer ? "Je suis à 5 km, je peux passer samedi matin." : "J'en ai en trop, je peux vous en laisser deux."}
            help="10 à 500 caractères. Seul l'initiateur le lit."
          />
          <Field label={`${isOffer ? "Quantité souhaitée" : "Quantité proposée"} (${unitWord}, facultatif)`} keyboardType="decimal-pad" value={qty} onChangeText={setQty} error={qtyOk ? null : "Supérieure à 0"} />
          {error ? <ErrorText>{error}</ErrorText> : null}
          <Button
            color={colors.blue}
            label={panel === "respond" ? "Envoyer ma réponse" : "Enregistrer"}
            disabled={text.trim().length < 10 || !qtyOk}
            busy={mutation.isPending}
            onPress={() =>
              panel === "respond"
                ? run("/responses", { message: text.trim(), quantity: qtyNum })
                : run("/responses/mine", { message: text.trim(), quantity: qtyNum }, "PUT")
            }
          />
        </Card>
      ) : null}

      {error && !panel ? <ErrorText>{error}</ErrorText> : null}
      <ReviewPrompt interactionId={h.id} color={colors.blue} />
      {!h.initiator.isMe ? <ReportPost postId={h.id} /> : null}
      <P small muted>
        Entraide entre membres : l'app met en relation, sans prix ni paiement, et ne garantit pas les produits. Médicaments, vermifuges, soins et animaux sont interdits ; signalez toute annonce suspecte au service client.
      </P>
    </ScrollView>
  );
}
