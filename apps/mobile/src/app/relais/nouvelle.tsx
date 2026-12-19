import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Switch, View } from "react-native";
import { Text } from "../../components/text";
import {
  RELAY_EXPERIENCES,
  RELAY_EXPERIENCE_LABELS,
  RELAY_MAX_SLOTS,
  RELAY_SPAN_DAYS,
  RELAY_TASKS,
  RELAY_TASK_LABELS,
  addDaysYmd,
  daysBetweenYmd,
  parisYmd,
  type RelayExperience,
  type RelayTask,
} from "@equideos/shared";
import { Button, Card, ErrorText, Field, P, Screen, SectionLabel } from "../../components/ui";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { confirmAction } from "../../lib/confirm";
import { colors, fonts, space } from "../../lib/theme";

const toIso = (fr: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(fr.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const toFr = (iso: string) => iso.split("-").reverse().join("/");
const hhmm = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s.trim());

interface SlotDraft {
  date: string;
  start: string;
  end: string;
}

/**
 * Demander un relais. L'adresse et les codes d'accès ne sont jamais demandés ici : ils se donnent dans la conversation
 * privée, une fois le relais confirmé.
 */
export default function NouveauRelais() {
  const { state } = useAuth();
  const qc = useQueryClient();
  const defaultPostal = state.status === "signedIn" ? state.me.postalCode : "";
  const [postalCode, setPostalCode] = useState(defaultPostal);
  useEffect(() => {
    if (defaultPostal) setPostalCode((c) => c || defaultPostal);
  }, [defaultPostal]);
  const tomorrow = toFr(addDaysYmd(parisYmd(new Date()), 1));
  const [tasks, setTasks] = useState<RelayTask[]>([]);
  const [description, setDescription] = useState("");
  const [horses, setHorses] = useState("1");
  const [experience, setExperience] = useState<RelayExperience>("comfortable");
  const [constraints, setConstraints] = useState("");
  const [slots, setSlots] = useState<SlotDraft[]>([{ date: tomorrow, start: "08:00", end: "09:00" }]);
  const [repeatUntil, setRepeatUntil] = useState("");
  const [accept, setAccept] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const horseCount = Number(horses);
  const slotErrors = slots.map((s) => (!toIso(s.date) ? "Date JJ/MM/AAAA" : !hhmm(s.start) || !hhmm(s.end) ? "Heures HH:MM" : s.end <= s.start ? "La fin doit suivre le début" : null));
  const valid =
    /^\d{5}$/.test(postalCode) && tasks.length > 0 && description.trim().length >= 20 && horseCount >= 1 && horseCount <= 10 && slots.length > 0 && slotErrors.every((e) => !e) && accept;

  const setSlot = (i: number, k: keyof SlotDraft, v: string) => setSlots((all) => all.map((s, j) => (j === i ? { ...s, [k]: v } : s)));

  /** Raccourci « répéter chaque jour jusqu'au … » à partir du premier créneau ; les créneaux restent modifiables. */
  const repeat = () => {
    const first = slots[0];
    const from = first && toIso(first.date);
    const to = toIso(repeatUntil);
    if (!first || !from || !to) return setError("Indiquez la date du premier créneau et la date de fin au format JJ/MM/AAAA.");
    const n = daysBetweenYmd(from, to);
    if (n < 1 || n > RELAY_SPAN_DAYS) return setError(`La répétition doit tenir dans les ${RELAY_SPAN_DAYS} jours.`);
    const generated = Array.from({ length: Math.min(n + 1, RELAY_MAX_SLOTS) }, (_, k) => ({ date: toFr(addDaysYmd(from, k)), start: first.start, end: first.end }));
    setSlots(generated);
    setError(n + 1 > RELAY_MAX_SLOTS ? `${RELAY_MAX_SLOTS} créneaux au plus : la répétition s'arrête au ${generated.at(-1)!.date}.` : null);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ id: string; warnings: string[] }>("/v1/relays", {
        method: "POST",
        body: {
          postalCode,
          tasks,
          description: description.trim(),
          horseCount,
          experience,
          constraints: constraints.trim() || undefined,
          slots: slots.map((s) => ({ date: toIso(s.date), start: s.start.trim(), end: s.end.trim() })),
          acceptWarning: true,
        },
      });
      await qc.invalidateQueries({ queryKey: ["relays"] });
      await qc.invalidateQueries({ queryKey: ["map"] });
      if (res.warnings.length)
        await confirmAction(
          "Vérifiez votre demande",
          `Votre texte évoque « ${res.warnings.join(", ")} ». Les soins, injections, transports et la monte sont exclus du relais : modifiez la description si besoin.`,
          "Compris",
        );
      router.replace(`/relais/${res.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Publication impossible.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Card accent={colors.green}>
        <SectionLabel>Ce dont vos chevaux ont besoin</SectionLabel>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space(1) }}>
          {RELAY_TASKS.map((t) => {
            const on = tasks.includes(t);
            return (
              <Pressable
                key={t}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                onPress={() => setTasks((all) => (on ? all.filter((x) => x !== t) : [...all, t]))}
                style={[chip, on && { backgroundColor: colors.greenSoft, borderColor: colors.green }]}
              >
                <Text style={{ color: on ? colors.green : colors.ink, fontWeight: on ? "700" : "400", fontSize: fonts.small }}>
                  {on ? "✓ " : ""}
                  {RELAY_TASK_LABELS[t]}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Field
          label="Description"
          multiline
          value={description}
          onChangeText={setDescription}
          placeholder="Deux juments au pré : foin le matin, vérifier l'eau et l'état général."
          help="20 caractères au moins. Pas d'adresse ici : elle se donne dans la conversation, une fois le relais confirmé."
        />
        <Field label="Nombre de chevaux" keyboardType="number-pad" maxLength={2} value={horses} onChangeText={setHorses} error={horses && (horseCount < 1 || horseCount > 10) ? "De 1 à 10" : null} />
        <View style={{ gap: 4 }}>
          <P small style={{ fontWeight: "600" }}>Expérience souhaitée</P>
          {RELAY_EXPERIENCES.map((x) => (
            <Pressable key={x} accessibilityRole="radio" accessibilityState={{ checked: experience === x }} onPress={() => setExperience(x)} style={{ minHeight: 40, justifyContent: "center" }}>
              <Text style={{ color: colors.ink, fontWeight: experience === x ? "700" : "400" }}>
                {experience === x ? "● " : "○ "}
                {RELAY_EXPERIENCE_LABELS[x]}
              </Text>
            </Pressable>
          ))}
          <P small muted>Déclaratif, jamais vérifié par l'app.</P>
        </View>
        <Field label="Contraintes (facultatif)" multiline value={constraints} onChangeText={setConstraints} placeholder="Jument difficile à attraper, chien sur place…" />
        <Field label="Code postal" keyboardType="number-pad" maxLength={5} value={postalCode} onChangeText={setPostalCode} help="Seule la commune est montrée." />
      </Card>

      <Card accent={colors.green}>
        <SectionLabel>Créneaux ({slots.length}/{RELAY_MAX_SLOTS})</SectionLabel>
        {slots.map((s, i) => (
          <View key={i} style={{ gap: 4, borderBottomWidth: i < slots.length - 1 ? 1 : 0, borderBottomColor: colors.border, paddingBottom: space(1) }}>
            <View style={{ flexDirection: "row", gap: space(1) }}>
              <View style={{ flex: 2 }}>
                <Field label={`Créneau ${i + 1} : date`} placeholder="JJ/MM/AAAA" value={s.date} onChangeText={(v) => setSlot(i, "date", v)} />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="De" placeholder="08:00" value={s.start} onChangeText={(v) => setSlot(i, "start", v)} />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="À" placeholder="09:00" value={s.end} onChangeText={(v) => setSlot(i, "end", v)} />
              </View>
            </View>
            {slotErrors[i] ? <ErrorText>{slotErrors[i]}</ErrorText> : null}
            {slots.length > 1 ? <Button kind="link" color={colors.green} label="Retirer ce créneau" onPress={() => setSlots((all) => all.filter((_, j) => j !== i))} /> : null}
          </View>
        ))}
        {slots.length < RELAY_MAX_SLOTS ? (
          <Button kind="secondary" color={colors.green} label="Ajouter un créneau" onPress={() => setSlots((all) => [...all, { ...(all.at(-1) ?? { date: tomorrow, start: "08:00", end: "09:00" }) }])} />
        ) : null}
        <View style={{ flexDirection: "row", gap: space(1), alignItems: "flex-end" }}>
          <View style={{ flex: 1 }}>
            <Field label="Répéter le 1er créneau chaque jour jusqu'au" placeholder="JJ/MM/AAAA" value={repeatUntil} onChangeText={setRepeatUntil} />
          </View>
          <View style={{ marginBottom: space(2) }}>
            <Button kind="secondary" color={colors.green} label="Répéter" onPress={repeat} />
          </View>
        </View>
        <P small muted>Le premier créneau commence au moins 2 h après la publication ; tous tiennent dans {RELAY_SPAN_DAYS} jours.</P>
      </Card>

      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Switch value={accept} onValueChange={setAccept} accessibilityLabel="J'ai lu l'avertissement" trackColor={{ true: colors.green }} thumbColor="#FFFFFF" />
          <Text style={{ flex: 1, color: colors.ink }}>
            J'ai compris : le relais est une entraide entre membres, sans garantie ni contrepartie proposée par l'app. Soins vétérinaires, injections, transport et monte sont exclus.
          </Text>
        </View>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button color={colors.green} label="Publier ma demande" busy={busy} disabled={!valid} onPress={() => void submit()} />
      </Card>
    </Screen>
  );
}

const chip = { minHeight: 40, paddingHorizontal: space(1.5), justifyContent: "center" as const, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card };
