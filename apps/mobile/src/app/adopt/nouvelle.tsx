import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Switch, View } from "react-native";
import { Text } from "../../components/text";
import {
  FOAL_KIND_HINTS,
  FOAL_MARE_MAX_DAYS,
  FOAL_ORPHAN_MAX_AGE_DAYS,
  FOAL_SEXES,
  FOAL_SEX_LABELS,
  FOAL_SIZES,
  FOAL_SIZE_LABELS,
  FOAL_TRAVEL,
  FOAL_TRAVEL_LABELS,
  FOAL_TRISTATE,
  FOAL_TRISTATE_LABELS,
  addDaysYmd,
  checkFoalText,
  foalBlockedMessage,
  parisYmd,
  type FoalKind,
  type FoalSex,
  type FoalSize,
  type FoalTravel,
  type FoalTristate,
} from "@equideos/shared";
import { Button, Card, ErrorText, Field, P, Screen, SectionLabel } from "../../components/ui";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { colors, fonts, space } from "../../lib/theme";
import type { FoalView } from "../../lib/types";

const toIso = (fr: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(fr.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const toFr = (iso: string) => iso.split("-").reverse().join("/");

function Choice<T extends string>({ options, value, onChange, label }: { options: readonly T[]; value: T | null; onChange: (v: T) => void; label: (v: T) => string }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {options.map((o) => (
        <Pressable
          key={o}
          accessibilityRole="radio"
          accessibilityState={{ checked: value === o }}
          onPress={() => onChange(o)}
          style={[chip, value === o && { backgroundColor: colors.tealSoft, borderColor: colors.teal }]}
        >
          <Text style={{ color: value === o ? colors.tealText : colors.ink, fontWeight: value === o ? "700" : "400", fontSize: fonts.small }}>{label(o)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Toggle({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} trackColor={{ true: colors.teal }} thumbColor="#FFFFFF" />
      <Text style={{ flex: 1, color: colors.ink }}>{label}</Text>
    </View>
  );
}

/**
 * Publier une annonce Adopt my foal (poulain orphelin ou poulinière à prêter). « Republier » arrive ici avec
 * l'annonce d'origine (?from=…) : le formulaire est prérempli, une nouvelle annonce est créée.
 */
export default function NouvelleAnnonceFoal() {
  const params = useLocalSearchParams<{ kind?: string; from?: string }>();
  const { state } = useAuth();
  const qc = useQueryClient();
  const defaultPostal = state.status === "signedIn" ? state.me.postalCode : "";
  const today = parisYmd(new Date());
  const [kind, setKind] = useState<FoalKind>(params.kind === "mare" ? "mare" : "orphan");
  const [eventDate, setEventDate] = useState(toFr(today));
  const [sex, setSex] = useState<FoalSex | null>(null);
  const [size, setSize] = useState<FoalSize | null>(null);
  const [breed, setBreed] = useState("");
  const [colostrum, setColostrum] = useState<FoalTristate | null>(null);
  const [feeding, setFeeding] = useState("");
  const [vetFollowed, setVetFollowed] = useState(false);
  const [mareAge, setMareAge] = useState("");
  const [lactating, setLactating] = useState(false);
  const [nursedBefore, setNursedBefore] = useState<FoalTristate | null>(null);
  const [vaccinated, setVaccinated] = useState(false);
  const [dewormed, setDewormed] = useState(false);
  const [travel, setTravel] = useState<FoalTravel | null>(null);
  const [maxDistance, setMaxDistance] = useState("100");
  const [description, setDescription] = useState("");
  const [postalCode, setPostalCode] = useState(defaultPostal);
  const [accept, setAccept] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (defaultPostal) setPostalCode((c) => c || defaultPostal);
  }, [defaultPostal]);

  const source = useQuery({ queryKey: ["foal-item", params.from], enabled: !!params.from, queryFn: () => api<FoalView>(`/v1/foals/${params.from}`) });
  useEffect(() => {
    const s = source.data;
    if (!s) return;
    setKind(s.kind);
    setEventDate(toFr(s.eventDate));
    setSex(s.sex);
    setSize(s.size);
    setBreed(s.breed ?? "");
    setColostrum(s.colostrum);
    setFeeding(s.feeding ?? "");
    setVetFollowed(s.vetFollowed);
    setMareAge(s.mareAge ? String(s.mareAge) : "");
    setNursedBefore(s.nursedBefore);
    setVaccinated(s.vaccinated);
    setDewormed(s.dewormed);
    setTravel(s.travel);
    setMaxDistance(String(s.maxDistanceKm));
    setDescription(s.description);
  }, [source.data]);

  const isOrphan = kind === "orphan";
  const dateIso = toIso(eventDate);
  const minDate = addDaysYmd(today, -(isOrphan ? FOAL_ORPHAN_MAX_AGE_DAYS : FOAL_MARE_MAX_DAYS));
  const dateError = !dateIso
    ? "Date JJ/MM/AAAA"
    : dateIso > today
      ? "Pas dans le futur"
      : dateIso < minDate
        ? isOrphan
          ? `Le poulain doit avoir ${FOAL_ORPHAN_MAX_AGE_DAYS} jours au plus`
          : `La perte doit dater de ${FOAL_MARE_MAX_DAYS} jours au plus`
        : null;
  const age = Number(mareAge);
  const dist = Number(maxDistance);
  const sale = checkFoalText(`${breed} ${description} ${isOrphan ? feeding : ""}`);
  const valid =
    !dateError &&
    !!size &&
    !!travel &&
    Number.isInteger(dist) &&
    dist >= 0 &&
    dist <= 500 &&
    description.trim().length >= 20 &&
    sale.length === 0 &&
    /^\d{5}$/.test(postalCode) &&
    accept &&
    (isOrphan ? !!sex && !!colostrum : lactating && Number.isInteger(age) && age >= 3 && age <= 30 && !!nursedBefore);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const common = { eventDate: dateIso, size, breed: breed.trim() || undefined, travel, maxDistanceKm: dist, description: description.trim(), postalCode, acceptWarning: true };
      const body = isOrphan
        ? { kind, ...common, sex, colostrum, feeding: feeding.trim() || undefined, vetFollowed }
        : { kind, ...common, lactating: true, mareAge: age, nursedBefore, vaccinated, dewormed };
      const res = await api<{ id: string; alerted: number }>("/v1/foals", { method: "POST", body });
      await qc.invalidateQueries({ queryKey: ["foals"] });
      await qc.invalidateQueries({ queryKey: ["map"] });
      router.replace(`/adopt/${res.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Publication impossible.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: params.from ? "Republier une annonce" : isOrphan ? "Poulain orphelin" : "Poulinière à prêter" }} />
      <Card accent={colors.teal}>
        <View style={{ flexDirection: "row", gap: space(1), flexWrap: "wrap" }}>
          {(["orphan", "mare"] as const).map((k) => (
            <Button key={k} color={colors.teal} kind={kind === k ? "primary" : "secondary"} label={k === "orphan" ? "Poulain orphelin" : "Poulinière à prêter"} onPress={() => setKind(k)} />
          ))}
        </View>
        <P small muted>{FOAL_KIND_HINTS[kind]}.</P>
        {isOrphan ? (
          <P small>
            Publiée, l'annonce alerte tout de suite les éleveurs à 200 km, même la nuit. Elle reste en ligne 72 heures, prolongeables tant que le poulain a moins de {FOAL_ORPHAN_MAX_AGE_DAYS} jours.
          </P>
        ) : (
          <P small>L'annonce reste en ligne jusqu'à {FOAL_MARE_MAX_DAYS} jours après la perte du poulain. Les propriétaires d'un orphelin à 200 km sont prévenus.</P>
        )}
      </Card>

      <Card accent={colors.teal}>
        <SectionLabel>{isOrphan ? "Le poulain" : "La jument"}</SectionLabel>
        <Field label={isOrphan ? "Date de naissance" : "Date de la mise bas ou de la perte"} placeholder="JJ/MM/AAAA" value={eventDate} onChangeText={setEventDate} error={dateError} />
        {isOrphan ? (
          <>
            <P small style={{ fontWeight: "600" }}>Sexe</P>
            <Choice options={FOAL_SEXES} value={sex} onChange={setSex} label={(v) => FOAL_SEX_LABELS[v]} />
          </>
        ) : (
          <>
            <Toggle value={lactating} onChange={setLactating} label="La jument est en lactation (obligatoire)" />
            <View style={{ width: 140 }}>
              <Field label="Âge (ans)" keyboardType="number-pad" maxLength={2} value={mareAge} onChangeText={setMareAge} error={mareAge && !(age >= 3 && age <= 30) ? "De 3 à 30 ans" : null} />
            </View>
          </>
        )}
        <P small style={{ fontWeight: "600" }}>{isOrphan ? "Gabarit attendu" : "Gabarit"}</P>
        <Choice options={FOAL_SIZES} value={size} onChange={setSize} label={(v) => FOAL_SIZE_LABELS[v]} />
        <Field label="Race ou type (facultatif)" value={breed} onChangeText={setBreed} maxLength={60} placeholder={isOrphan ? "Selle français" : "Trait breton"} />
        {isOrphan ? (
          <>
            <P small style={{ fontWeight: "600" }}>A reçu le colostrum</P>
            <Choice options={FOAL_TRISTATE} value={colostrum} onChange={setColostrum} label={(v) => FOAL_TRISTATE_LABELS[v]} />
            <Field label="Alimentation actuelle (facultatif)" value={feeding} onChangeText={setFeeding} maxLength={200} placeholder="Biberon de lait maternisé toutes les 2 heures" />
            <Toggle value={vetFollowed} onChange={setVetFollowed} label="Un vétérinaire suit le poulain" />
          </>
        ) : (
          <>
            <P small style={{ fontWeight: "600" }}>A déjà élevé un poulain qui n'était pas le sien</P>
            <Choice options={FOAL_TRISTATE} value={nursedBefore} onChange={setNursedBefore} label={(v) => FOAL_TRISTATE_LABELS[v]} />
            <Toggle value={vaccinated} onChange={setVaccinated} label="Vaccins à jour (déclaratif)" />
            <Toggle value={dewormed} onChange={setDewormed} label="Vermifugée (déclaratif)" />
          </>
        )}
      </Card>

      <Card accent={colors.teal}>
        <SectionLabel>Déplacement</SectionLabel>
        <Choice options={FOAL_TRAVEL} value={travel} onChange={setTravel} label={(v) => FOAL_TRAVEL_LABELS[kind][v]} />
        <View style={{ width: 180 }}>
          <Field label="Distance maximale (km)" keyboardType="number-pad" maxLength={3} value={maxDistance} onChangeText={setMaxDistance} error={maxDistance && !(dist >= 0 && dist <= 500) ? "De 0 à 500 km" : null} />
        </View>
        <Field
          label="Description"
          multiline
          maxLength={500}
          value={description}
          onChangeText={setDescription}
          placeholder={isOrphan ? "Pouliche née samedi, mère morte au poulinage. Vigoureuse, boit bien au biberon." : "Jument calme, poulain mort-né il y a 3 jours, beaucoup de lait."}
          help="20 à 500 caractères. Pas de nom d'élevage, d'adresse ni de numéro SIRE : ils s'échangent dans la conversation privée."
          error={sale.length ? foalBlockedMessage(sale) : null}
        />
        <Field label="Code postal" keyboardType="number-pad" maxLength={5} value={postalCode} onChangeText={setPostalCode} help="Seule la commune est montrée." />
      </Card>

      <Card>
        <Toggle
          value={accept}
          onChange={setAccept}
          label="J'ai compris : l'app met seulement en relation. Contrat de prêt, transport, suivi vétérinaire, papiers et éventuelle contrepartie se règlent entre propriétaires, hors de l'app. Aucune vente."
        />
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button color={colors.teal} label="Publier mon annonce" busy={busy} disabled={!valid} onPress={() => void submit()} />
      </Card>
    </Screen>
  );
}

const chip = { minHeight: 36, paddingHorizontal: space(1.25), justifyContent: "center" as const, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card };
