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
  teal: "#1E7F79", // Adopt my foal
  tealSoft: "#E3F2F1",
  danger: "#B42318",
} as const;

export const fonts = { title: 22, body: 16, small: 14 } as const;
export const space = (n: number) => n * 8;
