/**
 * Charte graphique v1 (décembre 2026) : fond clair, une couleur par service, orange Équidéos pour la marque.
 * Rendu « pas plat » (décidé le 19/12) : profondeur douce par ombres légères et dégradés pâles, coins arrondis.
 */
import { Platform } from "react-native";

export const colors = {
  background: "#FBFBF9",
  card: "#FFFFFF",
  ink: "#1C2127",
  muted: "#5A616B",
  border: "#E6E8E3",
  inputBorder: "#D3D6CF",
  track: "#ECEDE9",
  orange: "#ED8B00", // marque et Commander ensemble
  orangeText: "#A35400", // texte orange lisible sur fond clair
  orangeSoft: "#FFF3E0",
  green: "#2E7D46", // Trouver un relais, et barre au franco
  greenSoft: "#E7F4EB",
  blue: "#2F5FC4", // Se dépanner
  blueSoft: "#E9F0FD",
  teal: "#2CA9A1", // Adopt my foal : la couleur de son logo (fonds, repères, boutons avec texte foncé)
  tealText: "#1E7F79", // texte turquoise lisible sur fond clair
  tealSoft: "#E4F3F1",
  danger: "#B42318",
  dangerSoft: "#FDECEA",
} as const;

export type ServiceKey = "orders" | "relays" | "help" | "foals";

/** Les quatre services : couleur, teinte de fond, couleur de texte lisible, nom affiché. */
export const services: Record<ServiceKey, { label: string; color: string; soft: string; text: string }> = {
  orders: { label: "Commander ensemble", color: colors.orange, soft: colors.orangeSoft, text: colors.orangeText },
  relays: { label: "Trouver un relais", color: colors.green, soft: colors.greenSoft, text: colors.green },
  help: { label: "Se dépanner", color: colors.blue, soft: colors.blueSoft, text: colors.blue },
  foals: { label: "Adopt my foal", color: colors.teal, soft: colors.tealSoft, text: colors.tealText },
};

export const BASELINE = "L'entraide équestre, près de chez vous.";

export const fonts = { title: 24, body: 16, small: 14 } as const;
export const space = (n: number) => n * 8;
export const radius = { card: 20, button: 14, pill: 999 } as const;

/** Polices : Rubik pour les titres et chiffres, Nunito pour le texte (charte v1). */
export type Family = "Rubik" | "Nunito";
const NATIVE_FACES: Record<Family, Record<number, string>> = {
  Rubik: { 400: "Rubik_500Medium", 500: "Rubik_500Medium", 600: "Rubik_600SemiBold", 700: "Rubik_700Bold" },
  Nunito: { 400: "Nunito_400Regular", 600: "Nunito_600SemiBold", 700: "Nunito_700Bold", 800: "Nunito_800ExtraBold" },
};
const nearest = (faces: Record<number, string>, w: number) => {
  const keys = Object.keys(faces).map(Number);
  return keys.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));
};
/**
 * Style de police. Sur le web, une seule famille par police avec ses vraies graisses (déclarées dans lib/fonts) ;
 * sur téléphone, un fichier par graisse, donc pas de fontWeight (il ferait retomber sur la police système).
 */
export function font(family: Family, weight: number | string = 400): { fontFamily: string; fontWeight?: "400" | "500" | "600" | "700" | "800" } {
  const w = weight === "bold" ? 700 : weight === "normal" ? 400 : Number(weight) || 400;
  const faces = NATIVE_FACES[family];
  const n = nearest(faces, w);
  if (Platform.OS === "web") return { fontFamily: `${family}, system-ui, sans-serif`, fontWeight: String(n) as "400" };
  return { fontFamily: faces[n]! };
}

/** Ombres douces (prises en charge sur iOS, Android et web). */
export const shadow = {
  card: { boxShadow: "0px 1px 2px rgba(28, 33, 39, 0.04), 0px 8px 24px rgba(28, 33, 39, 0.06)" },
  raised: { boxShadow: "0px 2px 4px rgba(28, 33, 39, 0.06), 0px 14px 32px rgba(28, 33, 39, 0.10)" },
  tinted: (c: string) => ({ boxShadow: `0px 6px 16px ${hexA(c, 0.28)}` }),
} as const;

/** Couleur #RRGGBB avec transparence. */
export function hexA(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Couleurs claires (orange, turquoise) : texte foncé dessus ; les autres prennent du blanc. */
export const inkOn = (background: string) => (background === colors.orange || background === colors.teal ? colors.ink : "#FFFFFF");
/** Version lisible sur fond clair d'une couleur de service (pour un texte ou un lien). */
export const readable = (c: string) => (c === colors.teal ? colors.tealText : c === colors.orange ? colors.orangeText : c);
