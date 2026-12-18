import { CRC_PHONE } from "./constants";

/**
 * Messages du filtre de mots, partagés par l'API (refus) et l'app (alerte pendant la saisie) : le membre voit le
 * mot tel qu'il l'a écrit, la raison de la règle, et ce qu'il peut faire.
 */
const DISPLAY: Record<string, string> = {
  medicament: "médicament",
  phenylbutazone: "phénylbutazone",
  corticoide: "corticoïde",
  "a vendre": "à vendre",
  "poulain a vendre": "poulain à vendre",
  "cheval a vendre": "cheval à vendre",
  "jument a vendre": "jument à vendre",
  "poney a vendre": "poney à vendre",
  desinfectant: "désinfectant",
  "huile essentielle": "huile essentielle",
  homeopathie: "homéopathie",
  "plante medicinale": "plante médicinale",
};
export const displayWord = (w: string) => DISPLAY[w] ?? w;
const quoted = (words: string[]) => [...new Set(words.map(displayWord))].map((w) => `« ${w} »`).join(", ");

type BlockedFamily = "medicine" | "injection" | "animal";
const FAMILY: Record<string, BlockedFamily> = {
  seringue: "injection",
  aiguille: "injection",
  "poulain a vendre": "animal",
  "cheval a vendre": "animal",
  "jument a vendre": "animal",
  "poney a vendre": "animal",
};
const WHY: Record<BlockedFamily, string> = {
  medicine: "les médicaments et produits vétérinaires (vermifuges, antibiotiques, vaccins…) se délivrent sur ordonnance et ne peuvent pas passer d'un particulier à l'autre",
  injection: "le matériel d'injection relève du vétérinaire",
  animal: "Se dépanner n'échange pas d'animaux",
};

/** Refus d'une annonce Se dépanner : quel mot, pourquoi, quoi faire. */
export function helpBlockedMessage(words: string[]): string {
  const families = [...new Set(words.map((w) => FAMILY[w] ?? "medicine"))];
  const why = families.map((f) => WHY[f]).join(" ; ");
  return (
    `${quoted(words)} ${words.length > 1 ? "ne peuvent pas" : "ne peut pas"} figurer dans une annonce : ${why}. ` +
    `Retirez ${words.length > 1 ? "ces mots" : "ce mot"} de l'intitulé ou de la description. S'il s'agit en fait d'un aliment, d'un complément, de fourrage ou de litière, ` +
    `décrivez le produit autrement ; en cas de doute, appelez le service client au ${CRC_PHONE}.`
  );
}

/** Mots « à vérifier » : l'annonce part, le service client la relit. */
export function helpReviewMessage(words: string[]): string {
  return `Votre annonce contient ${quoted(words)} : elle sera relue par le service client. Rien à faire de votre côté.`;
}

/** Refus d'une annonce Adopt my foal qui évoque une vente. */
export function foalBlockedMessage(words: string[]): string {
  return (
    `${quoted(words)} ${words.length > 1 ? "évoquent" : "évoque"} une vente, interdite dans Adopt my foal : le service met en relation pour le prêt d'une poulinière, sans prix. ` +
    `Retirez ${words.length > 1 ? "ces mots" : "ce mot"}. Une éventuelle participation aux frais (pension, transport) se convient entre vous dans la conversation privée.`
  );
}
