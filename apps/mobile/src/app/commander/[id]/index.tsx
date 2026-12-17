import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { CRC_PHONE, endOfParisDay, formatEuros, formatShortFr, parseEurosInput, type GroupOrderAction } from "@equideos/shared";
import { Button, Card, EquideosLink, ErrorState, ErrorText, Field, FrancoBar, Loading, P, ParticipationBadge, SectionLabel, StatusBadge, Title } from "../../../components/ui";
import { api, ApiError } from "../../../lib/api";
import { confirmAction } from "../../../lib/confirm";
import { colors, space } from "../../../lib/theme";
import type { OrderView } from "../../../lib/types";

type Panel = null | "join" | "edit" | "cancel_order" | "extension" | "role";

/** Fiche commande : les boutons affichés sont exactement ceux de `allowedActions`, calculés par le serveur. */
export default function FicheCommande() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["group-order", id], queryFn: () => api<OrderView>(`/v1/group-orders/${id}`) });
  const [panel, setPanel] = useState<Panel>(null);
  const [amount, setAmount] = useState("");
  const [text, setText] = useState("");
  const [date, setDate] = useState("");
  const [roleKind, setRoleKind] = useState<"receiver" | "initiator">("receiver");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (m: { method: "POST" | "PATCH"; path: string; body?: unknown }) => api<{ order?: OrderView }>(`/v1${m.path}`, { method: m.method, body: m.body }),
    onSuccess: async () => {
      setPanel(null);
      setError(null);
      await qc.invalidateQueries();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Action impossible."),
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data)
    return (
      <View style={{ padding: space(2) }}>
        <ErrorState message={(q.error as Error)?.message ?? "Commande introuvable."} onRetry={() => void q.refetch()} />
      </View>
    );
  const o = q.data;
  const can = (a: GroupOrderAction) => o.allowedActions.includes(a);
  const run = (path: string, body?: unknown, method: "POST" | "PATCH" = "POST") => mutation.mutate({ method, path, body });
  const missing = Math.max(0, o.thresholdCents - o.totals.totalCents);
  const cents = parseEurosInput(amount);
  const isoDate = (() => {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
  })();

  /** Modifier ou se retirer peut faire repasser sous le franco : le serveur demande alors une confirmation. */
  const withThresholdConfirm = async (path: string, body: Record<string, unknown>, method: "POST" | "PATCH") => {
    try {
      await api(`/v1${path}`, { method, body });
      setPanel(null);
      await qc.invalidateQueries();
    } catch (e) {
      if (e instanceof ApiError && e.code === "WOULD_DROP_BELOW_THRESHOLD") {
        const ok = await confirmAction("Repasser sous le franco ?", `Il manquera ${formatEuros(Number(e.details.missingCents ?? 0))} HT pour le franco. L'initiateur sera prévenu.`);
        if (ok) run(path, { ...body, confirmBelowThreshold: true }, method);
      } else setError(e instanceof ApiError ? e.message : "Action impossible.");
    }
  };

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: space(2), gap: space(2), maxWidth: 720, width: "100%", alignSelf: "center" }} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}>
      <View style={{ gap: 4 }}>
        <Title>{o.commune}</Title>
        <P muted>
          {o.ecCode}
          {o.distanceKm !== null ? ` · à ${o.distanceKm} km` : ""}
        </P>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <StatusBadge status={o.status} />
          <P small>Jusqu'au {formatShortFr(endOfParisDay(o.deadline))}</P>
        </View>
      </View>

      <Card>
        <FrancoBar totals={o.totals} thresholdCents={o.thresholdCents} />
        {missing > 0 && (o.status === "seeking" || o.status === "draft") ? <P>Encore {formatEuros(missing)} HT pour le franco.</P> : null}
        <P small muted>
          {o.participantCount} participant{o.participantCount > 1 ? "s" : ""} · {o.progress.placedCount} commande(s) passée(s) · {o.progress.paidCount} réglée(s)
        </P>
      </Card>

      {o.status === "draft" ? (
        <Card accent={colors.orange}>
          <P>Brouillon visible de vous seul. Publiez-le pour que vos voisins puissent rejoindre.</P>
          {can("publish") ? <Button label="Publier" busy={mutation.isPending} onPress={() => run(`/group-orders/${o.id}/publish`)} /> : null}
        </Card>
      ) : null}

      {o.me ? (
        <Card>
          <SectionLabel>Ma participation</SectionLabel>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <P style={{ fontSize: 20, fontWeight: "700" }}>{formatEuros(o.me.estimateCents)} HT</P>
            <ParticipationBadge status={o.me.status} />
          </View>
          <P small muted>Visible par vous seul</P>
          {can("edit_estimate") ? <Button kind="secondary" label="Modifier mon estimation" onPress={() => setPanel("edit")} /> : null}
          {can("declare_placed") || can("declare_paid") || can("cancel_my_order") ? (
            <Button label="Déclarer mon avancement" onPress={() => router.push(`/commander/${o.id}/avancement`)} />
          ) : null}
          {can("withdraw") ? (
            <Button
              kind="link"
              label="Me retirer"
              onPress={async () => {
                if (await confirmAction("Vous retirer ?", "Votre estimation ne comptera plus dans le cumul. Vous pourrez rejoindre à nouveau avant la date limite."))
                  void withThresholdConfirm(`/group-orders/${o.id}/participation/withdraw`, {}, "POST");
              }}
            />
          ) : null}
        </Card>
      ) : null}

      {can("join") ? <Button label="Rejoindre cette commande" onPress={() => setPanel("join")} /> : null}

      {panel === "join" || panel === "edit" ? (
        <Card accent={colors.orange}>
          <Field label="Mon estimation (HT)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} help="Visible par vous seul. Les autres voient le cumul." />
          <Button
            label={panel === "join" ? "Rejoindre" : "Enregistrer"}
            disabled={!cents}
            busy={mutation.isPending}
            onPress={() =>
              panel === "join" ? run(`/group-orders/${o.id}/participation`, { estimateCents: cents }) : void withThresholdConfirm(`/group-orders/${o.id}/participation`, { estimateCents: cents }, "PATCH")
            }
          />
        </Card>
      ) : null}

      {o.pendingProposalForMe && can("answer_role_proposal") ? (
        <Card accent={colors.orange}>
          <P>L'initiateur vous propose le rôle {o.pendingProposalForMe.role === "receiver" ? "de réceptionnaire (la livraison se fait chez vous)" : "d'initiateur"}.</P>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button label="Accepter" onPress={() => run(`/role-proposals/${o.pendingProposalForMe!.id}/accept`)} />
            <Button kind="secondary" label="Refuser" onPress={() => run(`/role-proposals/${o.pendingProposalForMe!.id}/decline`)} />
          </View>
        </Card>
      ) : null}

      {o.pendingExtension ? (
        <Card accent={colors.orange}>
          <P>Report demandé au {formatShortFr(endOfParisDay(o.pendingExtension.proposedDeadline))}. Il faut l'accord de tous les participants.</P>
          {o.pendingExtension.message ? <P muted>« {o.pendingExtension.message} »</P> : null}
          {can("vote_extension") ? (
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button label="J'accepte" onPress={() => run(`/deadline-extensions/${o.pendingExtension!.id}/vote`, { accept: true })} />
              <Button kind="secondary" label="Je refuse" onPress={() => run(`/deadline-extensions/${o.pendingExtension!.id}/vote`, { accept: false })} />
            </View>
          ) : o.pendingExtension.myVote !== null ? (
            <P small>Votre réponse : {o.pendingExtension.myVote ? "oui" : "non"}</P>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <SectionLabel>Comment commander</SectionLabel>
        <P>1. Attendez le franco (conseillé).</P>
        <P>2. Commandez sur equideos.fr ou au {CRC_PHONE}.</P>
        <P>3. Citez {o.ecCode} en commentaire.</P>
        <P>4. Revenez déclarer « passée », puis « réglée ».</P>
        <EquideosLink />
      </Card>

      {o.conversation ? (
        <Card>
          <SectionLabel>Conversation du groupe</SectionLabel>
          <P small muted>
            {o.conversation.unread
              ? `${o.conversation.unread} message${o.conversation.unread > 1 ? "s" : ""} non lu${o.conversation.unread > 1 ? "s" : ""}.`
              : "Pour s'organiser : récupération, horaires, adresse du réceptionnaire."}
          </P>
          <Button
            label={o.conversation.unread ? `Ouvrir la conversation (${o.conversation.unread})` : "Ouvrir la conversation"}
            kind={o.conversation.unread ? "primary" : "secondary"}
            onPress={() => router.push(`/commander/${o.id}/conversation`)}
          />
        </Card>
      ) : null}

      {o.participants ? (
        <Card>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <SectionLabel>Participants · {o.participants.length}</SectionLabel>
            <P small muted>montants non affichés</P>
          </View>
          {o.participants.map((p) => (
            <View key={p.pseudo} style={{ flexDirection: "row", justifyContent: "space-between", minHeight: 44, alignItems: "center" }}>
              <View>
                <P style={{ fontWeight: "600" }}>{p.isMe ? "Vous" : p.pseudo}</P>
                <P small muted>
                  {p.roles.includes("initiator") ? "Initiateur" : "Participant"}
                  {p.roles.includes("receiver") ? " · Réceptionnaire" : ""}
                </P>
              </View>
              <ParticipationBadge status={p.status} />
            </View>
          ))}
          <P small muted>Livraison groupée chez le réceptionnaire. L'adresse est donnée en messagerie.</P>
        </Card>
      ) : null}

      {o.description ? (
        <Card>
          <SectionLabel>Description</SectionLabel>
          <P>{o.description}</P>
        </Card>
      ) : null}

      {/* Actions de l'initiateur et du réceptionnaire */}
      {can("propose_role") ? <Button kind="secondary" label="Proposer un rôle à un participant" onPress={() => setPanel("role")} /> : null}
      {panel === "role" ? (
        <Card accent={colors.orange}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button kind={roleKind === "receiver" ? "primary" : "secondary"} label="Réceptionnaire" onPress={() => setRoleKind("receiver")} />
            <Button kind={roleKind === "initiator" ? "primary" : "secondary"} label="Initiateur" onPress={() => setRoleKind("initiator")} />
          </View>
          <Field label="Pseudo du participant" autoCapitalize="none" value={text} onChangeText={setText} />
          <Button label="Proposer" disabled={!text} onPress={() => run(`/group-orders/${o.id}/role-proposals`, { role: roleKind, candidatePseudo: text })} />
        </Card>
      ) : null}
      {can("propose_extension") ? <Button kind="secondary" label="Demander un report de la date limite" onPress={() => setPanel("extension")} /> : null}
      {panel === "extension" ? (
        <Card accent={colors.orange}>
          <Field label="Nouvelle date limite" placeholder="JJ/MM/AAAA" value={date} onChangeText={setDate} />
          <Field label="Message aux participants (facultatif)" value={text} onChangeText={setText} />
          <Button label="Envoyer la demande" disabled={!isoDate} onPress={() => run(`/group-orders/${o.id}/deadline-extensions`, { deadline: isoDate, message: text || undefined })} />
        </Card>
      ) : null}
      {can("declare_delivered") ? (
        <Button
          label="Déclarer la livraison effectuée"
          onPress={async () => {
            if (await confirmAction("Livraison effectuée ?", "Tous les participants seront prévenus.")) run(`/group-orders/${o.id}/delivered`);
          }}
        />
      ) : null}
      {can("cancel_order") ? <Button kind="danger" label="Annuler la commande groupée" onPress={() => setPanel("cancel_order")} /> : null}
      {panel === "cancel_order" ? (
        <Card accent={colors.danger}>
          <Field label="Motif (obligatoire)" value={text} onChangeText={setText} />
          <Button
            kind="danger"
            label="Confirmer l'annulation"
            disabled={text.trim().length < 5}
            onPress={async () => {
              if (await confirmAction("Annuler la commande groupée ?", "Tous les participants seront prévenus. Cette action est définitive.")) run(`/group-orders/${o.id}/cancel`, { reason: text.trim() });
            }}
          />
        </Card>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </ScrollView>
  );
}
