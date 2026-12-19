import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Switch, View } from "react-native";
import { Text } from "../../components/text";
import {
  HELP_CATEGORIES,
  HELP_CATEGORY_RULES,
  HELP_DEFAULT_DAYS,
  HELP_MAX_DAYS,
  HELP_UNITS,
  HELP_UNIT_LABELS,
  addDaysYmd,
  checkHelpText,
  helpBlockedMessage,
  helpReviewMessage,
  parisYmd,
  type HelpCategory,
  type HelpKind,
  type HelpUnit,
} from "@equideos/shared";
import { Button, Card, ErrorText, Field, P, Screen, SectionLabel } from "../../components/ui";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { confirmAction } from "../../lib/confirm";
import { colors, fonts, space } from "../../lib/theme";
import type { HelpView } from "../../lib/types";

const toIso = (fr: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(fr.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const toFr = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Publier une annonce de dépannage (demande ou offre). « Republier » arrive ici avec l'annonce d'origine
 * (?from=…) : le formulaire est prérempli, une nouvelle annonce est créée.
 */
export default function NouvelleAnnonce() {
  const params = useLocalSearchParams<{ kind?: string; from?: string }>();
  const { state } = useAuth();
  const qc = useQueryClient();
  const defaultPostal = state.status === "signedIn" ? state.me.postalCode : "";
  const [kind, setKind] = useState<HelpKind>(params.kind === "offer" ? "offer" : "request");
  const [category, setCategory] = useState<HelpCategory | null>(null);
  const [product, setProduct] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState<HelpUnit>("bag");
  const [description, setDescription] = useState("");
  const [dlc, setDlc] = useState("");
  const [sealed, setSealed] = useState(false);
  const [urgent, setUrgent] = useState(false);
  const [deadline, setDeadline] = useState(toFr(addDaysYmd(parisYmd(new Date()), HELP_DEFAULT_DAYS)));
  const [postalCode, setPostalCode] = useState(defaultPostal);
  const [accept, setAccept] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existing, setExisting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (defaultPostal) setPostalCode((c) => c || defaultPostal);
  }, [defaultPostal]);

  const source = useQuery({ queryKey: ["help-item", params.from], enabled: !!params.from, queryFn: () => api<HelpView>(`/v1/help/${params.from}`) });
  useEffect(() => {
    const s = source.data;
    if (!s) return;
    setKind(s.kind);
    setCategory(s.category);
    setProduct(s.product);
    setQuantity(String(s.quantity).replace(".", ","));
    setUnit(s.unit);
    setDescription(s.description ?? "");
  }, [source.data]);

  const rules = category ? HELP_CATEGORY_RULES[category] : null;
  const needDlc = kind === "offer" && !!rules?.dlc;
  const needSealed = kind === "offer" && !!rules?.sealed;
  const qty = Number(quantity.replace(",", "."));
  const dlcIso = dlc ? toIso(dlc) : null;
  const deadlineIso = toIso(deadline);
  const today = parisYmd(new Date());
  const words = checkHelpText(`${product} ${description}`);
  const productBlocked = checkHelpText(product).blocked;
  const descriptionBlocked = checkHelpText(description).blocked;

  const dlcError = needDlc && dlc && !dlcIso ? "Date JJ/MM/AAAA" : dlcIso && dlcIso <= today ? "Au plus tôt demain" : null;
  const deadlineError = !deadlineIso
    ? "Date JJ/MM/AAAA"
    : deadlineIso < today
      ? "Pas dans le passé"
      : deadlineIso > addDaysYmd(today, HELP_MAX_DAYS)
        ? `${HELP_MAX_DAYS} jours au plus`
        : dlcIso && deadlineIso >= dlcIso
          ? "Avant la date limite de consommation"
          : null;
  const valid =
    !!category &&
    product.trim().length >= 3 &&
    qty > 0 &&
    (!needDlc || !!dlcIso) &&
    !dlcError &&
    (!needSealed || sealed) &&
    !deadlineError &&
    /^\d{5}$/.test(postalCode) &&
    words.blocked.length === 0 &&
    accept;

  const submit = async () => {
    setBusy(true);
    setError(null);
    setExisting(null);
    try {
      const res = await api<{ id: string; status: "open" | "pending_review"; review: string[] }>("/v1/help", {
        method: "POST",
        body: {
          kind,
          category,
          product: product.trim(),
          quantity: qty,
          unit,
          description: description.trim() || undefined,
          dlc: kind === "offer" && dlcIso ? dlcIso : undefined,
          sealed: needSealed ? sealed : undefined,
          urgent: kind === "request" ? urgent : false,
          deadline: deadlineIso,
          postalCode,
          acceptWarning: true,
        },
      });
      await qc.invalidateQueries({ queryKey: ["help"] });
      await qc.invalidateQueries({ queryKey: ["map"] });
      if (res.status === "pending_review")
        await confirmAction("Annonce envoyée au service client", "La catégorie « Autre » est vérifiée avant publication, sous 2 jours ouvrés. Vous serez prévenu.", "Compris");
      else if (res.review.length)
        await confirmAction("Annonce publiée", `${helpReviewMessage(res.review)} Elle reste visible en attendant.`, "Compris");
      router.replace(`/depanner/${res.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === "HELP_DUPLICATE" && typeof e.details.existingId === "string") setExisting(e.details.existingId);
      setError(e instanceof ApiError ? e.message : "Publication impossible.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: params.from ? "Republier une annonce" : kind === "offer" ? "Proposer un dépannage" : "Demander un dépannage" }} />
      <Card accent={colors.blue}>
        <View style={{ flexDirection: "row", gap: space(1) }}>
          {(["request", "offer"] as const).map((k) => (
            <Button key={k} color={colors.blue} kind={kind === k ? "primary" : "secondary"} label={k === "request" ? "Je cherche" : "Je propose"} onPress={() => setKind(k)} />
          ))}
        </View>
        <SectionLabel>Catégorie</SectionLabel>
        <View style={{ gap: 4 }}>
          {HELP_CATEGORIES.map((c) => (
            <Pressable key={c} accessibilityRole="radio" accessibilityState={{ checked: category === c }} onPress={() => setCategory(c)} style={{ minHeight: 44, justifyContent: "center" }}>
              <Text style={{ color: colors.ink, fontSize: fonts.body, fontWeight: category === c ? "700" : "400" }}>
                {category === c ? "● " : "○ "}
                {HELP_CATEGORY_RULES[c].label}
                <Text style={{ color: colors.muted, fontWeight: "400", fontSize: fonts.small }}> · {HELP_CATEGORY_RULES[c].hint}</Text>
              </Text>
            </Pressable>
          ))}
        </View>
        <P small muted>Médicaments, vermifuges, produits de soin et animaux sont interdits.</P>
      </Card>

      <Card accent={colors.blue}>
        <Field
          label="Produit"
          value={product}
          onChangeText={setProduct}
          maxLength={80}
          placeholder={kind === "offer" ? "Floconnés, sac de 20 kg" : "Foin de prairie"}
          error={productBlocked.length ? helpBlockedMessage(productBlocked) : null}
        />
        <View style={{ flexDirection: "row", gap: space(1) }}>
          <View style={{ width: 110 }}>
            <Field label="Quantité" keyboardType="decimal-pad" value={quantity} onChangeText={setQuantity} error={quantity && !(qty > 0) ? "Supérieure à 0" : null} />
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <P small style={{ fontWeight: "600" }}>Unité</P>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {HELP_UNITS.map((u) => (
                <Pressable
                  key={u}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: unit === u }}
                  onPress={() => setUnit(u)}
                  style={[chip, unit === u && { backgroundColor: colors.blueSoft, borderColor: colors.blue }]}
                >
                  <Text style={{ color: unit === u ? colors.blue : colors.ink, fontWeight: unit === u ? "700" : "400", fontSize: fonts.small }}>{HELP_UNIT_LABELS[u][0]}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        </View>
        <Field label="Description (facultatif)" multiline maxLength={500} value={description} onChangeText={setDescription} placeholder={kind === "offer" ? "Sacs fermés, stockés au sec." : "Pour finir la semaine, en attendant ma livraison."} error={descriptionBlocked.length ? helpBlockedMessage(descriptionBlocked) : null} />
        {words.review.length && !words.blocked.length ? <P small muted>{helpReviewMessage(words.review)}</P> : null}
        {kind === "offer" && rules ? (
          <>
            <Field
              label={needDlc ? "Date limite de consommation" : "Date limite de consommation (facultatif)"}
              placeholder="JJ/MM/AAAA"
              value={dlc}
              onChangeText={setDlc}
              error={dlcError}
              help="L'annonce s'arrête au plus tard la veille."
            />
            {needSealed ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <Switch value={sealed} onValueChange={setSealed} accessibilityLabel="Emballage d'origine fermé" trackColor={{ true: colors.blue }} thumbColor="#FFFFFF" />
                <Text style={{ flex: 1, color: colors.ink }}>Emballage d'origine fermé (obligatoire pour les aliments et compléments)</Text>
              </View>
            ) : null}
          </>
        ) : null}
        {kind === "request" ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Switch value={urgent} onValueChange={setUrgent} accessibilityLabel="Besoin urgent" trackColor={{ true: colors.blue }} thumbColor="#FFFFFF" />
            <Text style={{ flex: 1, color: colors.ink }}>Urgent : j'en ai besoin sous 48 h (les voisins qui l'ont choisi sont alertés)</Text>
          </View>
        ) : null}
        <Field label="Annonce visible jusqu'au" placeholder="JJ/MM/AAAA" value={deadline} onChangeText={setDeadline} error={deadlineError} help={`${HELP_DEFAULT_DAYS} jours par défaut, ${HELP_MAX_DAYS} au plus. Prolongeable une fois.`} />
        <Field label="Code postal" keyboardType="number-pad" maxLength={5} value={postalCode} onChangeText={setPostalCode} help="Seule la commune est montrée." />
      </Card>

      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Switch value={accept} onValueChange={setAccept} accessibilityLabel="J'ai lu l'avertissement" trackColor={{ true: colors.blue }} thumbColor="#FFFFFF" />
          <Text style={{ flex: 1, color: colors.ink }}>
            J'ai compris : pas de médicament, de vermifuge, de produit de soin ni d'animal ; aucune garantie de l'app ; la contrepartie éventuelle se convient entre membres, hors de l'app.
          </Text>
        </View>
        {error ? <ErrorText>{error}</ErrorText> : null}
        {existing ? <Button kind="link" color={colors.blue} label="Voir mon annonce existante" onPress={() => router.replace(`/depanner/${existing}`)} /> : null}
        <Button color={colors.blue} label="Publier mon annonce" busy={busy} disabled={!valid} onPress={() => void submit()} />
      </Card>
    </Screen>
  );
}

const chip = { minHeight: 36, paddingHorizontal: space(1.25), justifyContent: "center" as const, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card };
