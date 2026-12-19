import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./text";
import { POST_REPORT_REASON_LABELS, POST_REPORT_REASONS, type PostReportReason } from "@equideos/shared";
import { Button, Card, ErrorText, Field, P } from "./ui";
import { api, ApiError } from "../lib/api";
import { colors, fonts, space } from "../lib/theme";

/**
 * « Signaler l'annonce » au service client, pour un membre qui n'en est pas l'auteur.
 * Un motif dans une liste fermée, une précision facultative (obligatoire pour « Autre »).
 */
export function ReportPost({ postId }: { postId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<PostReportReason | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (done) return <P small muted>Merci, le service client va regarder cette annonce. L'auteur ne sait pas qui l'a signalée.</P>;
  if (!open)
    return (
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} hitSlop={8} style={{ alignSelf: "flex-start" }}>
        <Text style={styles.link}>Signaler cette annonce</Text>
      </Pressable>
    );

  const send = async () => {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/v1/posts/${postId}/report`, { method: "POST", body: { reason, ...(note.trim() ? { note: note.trim() } : {}) } });
      setDone(true);
    } catch (e) {
      if (e instanceof ApiError && e.code === "ALREADY_REPORTED") setDone(true);
      else setError(e instanceof Error ? e.message : "Le signalement n'a pas pu être envoyé.");
    } finally {
      setBusy(false);
    }
  };
  const noteOk = reason !== "other" || note.trim().length >= 5;

  return (
    <Card accent={colors.danger}>
      <P>Pourquoi signalez-vous cette annonce ?</P>
      <View style={{ gap: space(1) }}>
        {POST_REPORT_REASONS.map((r) => (
          <Pressable
            key={r}
            accessibilityRole="radio"
            accessibilityState={{ checked: reason === r }}
            onPress={() => setReason(r)}
            style={[styles.choice, reason === r && styles.choiceOn]}
          >
            <Text style={[styles.choiceText, reason === r && { fontWeight: "700" }]}>{POST_REPORT_REASON_LABELS[r]}</Text>
          </Pressable>
        ))}
      </View>
      <Field
        label={reason === "other" ? "Précisez" : "Précision (facultatif)"}
        value={note}
        onChangeText={setNote}
        maxLength={300}
        multiline
        error={noteOk ? null : "5 caractères au moins"}
        help="Seul le service client la lit. L'auteur ne saura pas qui a signalé."
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <View style={{ flexDirection: "row", gap: space(1) }}>
        <View style={{ flex: 1 }}>
          <Button label="Annuler" kind="secondary" onPress={() => setOpen(false)} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label="Signaler" kind="danger" disabled={!reason || !noteOk} busy={busy} onPress={() => void send()} />
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  link: { fontSize: fonts.small - 1, color: colors.muted, textDecorationLine: "underline" },
  choice: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: space(1.5), paddingVertical: space(1) },
  choiceOn: { borderColor: colors.danger, backgroundColor: colors.background },
  choiceText: { fontSize: fonts.small, color: colors.ink },
});
