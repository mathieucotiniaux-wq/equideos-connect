/** Charte graphique v1 (décembre 2026) : fond clair, une couleur par service, orange Équidéos pour la marque. */
export const colors = {
  background: "#FBFBF9",
  card: "#FFFFFF",
  ink: "#1C2127",
  muted: "#5B6470",
  border: "#E3E5E8",
  orange: "#ED8B00", // marque et Commander ensemble
  orangeText: "#A35400", // texte orange lisible sur fond clair
  orangeSoft: "#FDF1DF",
  green: "#2E7D46", // Trouver un relais, et barre au franco
  greenSoft: "#E6F2EA",
  blue: "#2F5FC4", // Se dépanner
  blueSoft: "#E8EEFA",
  teal: "#2CA9A1", // Adopt my foal : la couleur de son logo (fonds, repères, boutons avec texte foncé)
  tealText: "#1E7F79", // texte turquoise lisible sur fond clair
  tealSoft: "#E3F2F1",
  danger: "#B42318",
} as const;

export const fonts = { title: 22, body: 16, small: 14 } as const;
export const space = (n: number) => n * 8;

/** Couleurs claires (orange, turquoise) : texte foncé dessus ; les autres prennent du blanc. */
export const inkOn = (background: string) => (background === colors.orange || background === colors.teal ? colors.ink : "#FFFFFF");
/** Version lisible sur fond clair d'une couleur de service (pour un texte ou un lien). */
export const readable = (c: string) => (c === colors.teal ? colors.tealText : c === colors.orange ? colors.orangeText : c);
