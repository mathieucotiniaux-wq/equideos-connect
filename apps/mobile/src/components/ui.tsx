/**
 * Composants de base : fond clair, cartes blanches, cibles tactiles d'au moins 44 px,
 * jamais d'information portée par la seule couleur (chaque statut a un libellé).
 */
import type { ReactNode } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  EQUIDEOS_URL,
  FOAL_RESPONSE_STATUS_LABELS,
  FOAL_STATUS_LABELS,
  formatEuros,
  GROUP_ORDER_STATUS_LABELS,
  HELP_CLOSE_REASON_LABELS,
  HELP_RESPONSE_STATUS_LABELS,
  HELP_STATUS_LABELS,
  PARTICIPATION_STATUS_LABELS,
  RELAY_RESPONSE_STATUS_LABELS,
  RELAY_STATUS_LABELS,
  type FoalResponseStatus,
  type FoalStatus,
  type GroupOrderStatus,
  type HelpCloseReason,
  type HelpResponseStatus,
  type HelpStatus,
  type ParticipationStatus,
  type RelayResponseStatus,
  type RelayStatus,
} from "@equideos/shared";
import { colors, fonts, inkOn, readable, space } from "../lib/theme";

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  const body = <View style={styles.inner}>{children}</View>;
  return (
    <SafeAreaView style={styles.screen} edges={["left", "right", "bottom"]}>
      {scroll ? <ScrollView contentContainerStyle={styles.scroll}>{body}</ScrollView> : body}
    </SafeAreaView>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return (
    <Text style={styles.title} accessibilityRole="header">
      {children}
    </Text>
  );
}

export function P({ children, muted, small, style }: { children: ReactNode; muted?: boolean; small?: boolean; style?: object }) {
  return <Text style={[styles.p, muted && { color: colors.muted }, small && { fontSize: fonts.small }, style]}>{children}</Text>;
}

export function Card({ children, accent }: { children: ReactNode; accent?: string }) {
  return <View style={[styles.card, accent ? { borderLeftWidth: 4, borderLeftColor: accent } : null]}>{children}</View>;
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <Text style={styles.section}>{children}</Text>;
}

type ButtonKind = "primary" | "secondary" | "danger" | "link";
/** `color` : couleur du service (vert pour Trouver un relais) ; sans elle, l'orange de la marque. */
export function Button({ label, onPress, kind = "primary", disabled, busy, color }: { label: string; onPress: () => void; kind?: ButtonKind; disabled?: boolean; busy?: boolean; color?: string }) {
  const off = disabled || busy;
  const tint =
    color && kind === "primary"
      ? { box: { backgroundColor: color }, text: { color: inkOn(color) } }
      : color && kind === "secondary"
        ? { box: { borderColor: color }, text: { color: readable(color) } }
        : color && kind === "link"
          ? { box: null, text: { color: readable(color) } }
          : { box: null, text: null };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [styles.button, styles[`button_${kind}`], tint.box, off && { opacity: 0.5 }, pressed && { opacity: 0.8 }]}
    >
      {busy ? (
        <ActivityIndicator color={kind === "primary" ? (color ? inkOn(color) : "#fff") : readable(color ?? colors.orange)} />
      ) : (
        <Text style={[styles.buttonText, styles[`buttonText_${kind}`], tint.text]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function Field({ label, help, error, ...props }: TextInputProps & { label: string; help?: string; error?: string | null }) {
  return (
    <View style={{ marginBottom: space(2) }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={colors.muted} style={[styles.input, props.multiline ? { minHeight: 96, textAlignVertical: "top" } : null, error ? { borderColor: colors.danger } : null]} {...props} />
      {help ? <P small muted>{help}</P> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <Text style={styles.error} accessibilityRole="alert">
      {children}
    </Text>
  );
}

export function Loading() {
  return (
    <View style={{ padding: space(4), alignItems: "center" }}>
      <ActivityIndicator color={colors.orange} accessibilityLabel="Chargement" />
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Card>
      <ErrorText>{message}</ErrorText>
      <Button label="Réessayer" kind="secondary" onPress={onRetry} />
    </Card>
  );
}

/** Barre de progression : orange en cours, verte au franco ; part commandée et part réglée en teintes plus foncées. */
export function FrancoBar({ totals, thresholdCents }: { totals: { totalCents: number; placedCents: number; paidCents: number }; thresholdCents: number }) {
  const reached = totals.totalCents >= thresholdCents;
  const pct = (c: number) => `${Math.min(100, Math.round((c / thresholdCents) * 100))}%` as const;
  const base = reached ? colors.green : colors.orange;
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={`${formatEuros(totals.totalCents)} sur ${formatEuros(thresholdCents)} HT`} accessibilityValue={{ min: 0, max: 100, now: Math.min(100, Math.round((totals.totalCents / thresholdCents) * 100)) }}>
      <View style={styles.barTrack}>
        <View style={[styles.barFill, { width: pct(totals.totalCents), backgroundColor: base, opacity: 0.45 }]} />
        <View style={[styles.barFill, { width: pct(totals.placedCents), backgroundColor: base, opacity: 0.75 }]} />
        <View style={[styles.barFill, { width: pct(totals.paidCents), backgroundColor: base }]} />
      </View>
      <P small>
        <Text style={{ fontWeight: "700" }}>{formatEuros(totals.totalCents)}</Text> / {formatEuros(thresholdCents)} HT · {Math.round((totals.totalCents / thresholdCents) * 100)} %
        {reached ? " · franco atteint" : ""}
      </P>
    </View>
  );
}

export function StatusBadge({ status }: { status: GroupOrderStatus }) {
  const green = status === "franco_reached" || status === "completed" || status === "delivered";
  return (
    <View style={[styles.badge, { backgroundColor: green ? colors.greenSoft : colors.orangeSoft }]}>
      <Text style={[styles.badgeText, { color: green ? colors.green : colors.orangeText }]}>{GROUP_ORDER_STATUS_LABELS[status]}</Text>
    </View>
  );
}

/** Statut d'une demande de relais : vert tant qu'elle avance, gris une fois close sans relais. */
export function RelayStatusBadge({ status }: { status: RelayStatus }) {
  const grey = status === "expired" || status === "cancelled" || status === "closed_undeclared";
  return (
    <View style={[styles.badge, { backgroundColor: grey ? "#EEF0F2" : colors.greenSoft }]}>
      <Text style={[styles.badgeText, { color: grey ? colors.muted : colors.green }]}>{RELAY_STATUS_LABELS[status]}</Text>
    </View>
  );
}

/** Statut d'une annonce de dépannage : bleu ouverte, gris fermée (avec le motif). */
export function HelpStatusBadge({ status, closeReason, exchange }: { status: HelpStatus; closeReason: HelpCloseReason | null; exchange?: boolean }) {
  const grey = status === "closed" && closeReason !== "resolved" && closeReason !== "resolved_outside";
  const label = status === "closed" && closeReason ? HELP_CLOSE_REASON_LABELS[closeReason] : exchange ? "Échange en cours" : HELP_STATUS_LABELS[status];
  return (
    <View style={[styles.badge, { backgroundColor: grey ? "#EEF0F2" : colors.blueSoft }]}>
      <Text style={[styles.badgeText, { color: grey ? colors.muted : colors.blue }]}>{label}</Text>
    </View>
  );
}

export function HelpResponseBadge({ status }: { status: HelpResponseStatus }) {
  return <Text style={styles.partBadge}>{HELP_RESPONSE_STATUS_LABELS[status]}</Text>;
}

/** Statut d'une annonce Adopt my foal : turquoise publiée ou en relation, gris sinon. */
export function FoalStatusBadge({ status, proposal }: { status: FoalStatus; proposal?: boolean }) {
  const grey = status !== "open" && status !== "matched";
  const label = status === "open" && proposal ? "Mise en relation proposée" : FOAL_STATUS_LABELS[status];
  return (
    <View style={[styles.badge, { backgroundColor: grey ? "#EEF0F2" : colors.tealSoft }]}>
      <Text style={[styles.badgeText, { color: grey ? colors.muted : colors.tealText }]}>{label}</Text>
    </View>
  );
}

export function FoalResponseBadge({ status }: { status: FoalResponseStatus }) {
  return <Text style={styles.partBadge}>{FOAL_RESPONSE_STATUS_LABELS[status]}</Text>;
}

export function UrgentBadge() {
  return (
    <View style={[styles.badge, { backgroundColor: "#FDECEA" }]}>
      <Text style={[styles.badgeText, { color: colors.danger }]}>Urgent</Text>
    </View>
  );
}

export function ResponseBadge({ status }: { status: RelayResponseStatus }) {
  return <Text style={styles.partBadge}>{RELAY_RESPONSE_STATUS_LABELS[status]}</Text>;
}

export function ParticipationBadge({ status }: { status: ParticipationStatus }) {
  return <Text style={styles.partBadge}>{PARTICIPATION_STATUS_LABELS[status]}</Text>;
}

/** Lien vers equideos.fr, présent sur les écrans principaux. */
export function EquideosLink() {
  return <Button kind="link" label="Commander sur equideos.fr" onPress={() => void Linking.openURL(EQUIDEOS_URL)} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1 },
  inner: { padding: space(2), gap: space(2), width: "100%", maxWidth: 720, alignSelf: "center" },
  title: { fontSize: fonts.title, fontWeight: "700", color: colors.ink },
  p: { fontSize: fonts.body, color: colors.ink, lineHeight: 22 },
  card: { backgroundColor: colors.card, borderRadius: 12, padding: space(2), gap: space(1), borderWidth: 1, borderColor: colors.border },
  section: { fontSize: 12, fontWeight: "700", letterSpacing: 1, color: colors.muted, textTransform: "uppercase" },
  button: { minHeight: 48, borderRadius: 10, paddingHorizontal: space(2), alignItems: "center", justifyContent: "center" },
  button_primary: { backgroundColor: colors.orange },
  button_secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.orange },
  button_danger: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.danger },
  button_link: { minHeight: 44, paddingHorizontal: 0 },
  buttonText: { fontSize: fonts.body, fontWeight: "700" },
  buttonText_primary: { color: "#1C2127" },
  buttonText_secondary: { color: colors.orangeText },
  buttonText_danger: { color: colors.danger },
  buttonText_link: { color: colors.orangeText, textDecorationLine: "underline" },
  label: { fontSize: fonts.small, fontWeight: "600", color: colors.ink, marginBottom: 4 },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: space(1.5), fontSize: fonts.body, backgroundColor: colors.card, color: colors.ink },
  error: { color: colors.danger, fontSize: fonts.small, marginVertical: 4 },
  barTrack: { height: 12, borderRadius: 6, backgroundColor: "#EEF0F2", overflow: "hidden", marginVertical: 6 },
  barFill: { position: "absolute", left: 0, top: 0, bottom: 0, borderRadius: 6 },
  badge: { alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  badgeText: { fontSize: 13, fontWeight: "700" },
  partBadge: { fontSize: 13, color: colors.muted, fontWeight: "600" },
});
