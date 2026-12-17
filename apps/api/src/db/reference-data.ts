/**
 * Données de référence de DÉMONSTRATION.
 * - Grille de franco : seuils publics d'equideos.fr (350 € HT zones 1-2, 450 € HT zone 3, pas de franco en zone 4).
 * - Rattachement des départements aux zones : PROVISOIRE, à remplacer par l'annexe des zones d'Équidéos.
 * - Communes : quelques communes autour de Loudéac, coordonnées approximatives ; l'import complet viendra des données IGN.
 */
export const ZONES = [
  { code: "Z1", label: "Zone 1", thresholdCents: 35_000 },
  { code: "Z2", label: "Zone 2", thresholdCents: 35_000 },
  { code: "Z3", label: "Zone 3", thresholdCents: 45_000 },
  { code: "Z4", label: "Zone 4", thresholdCents: null },
] as const;

export const DEMO_ZONE_RULES: Record<string, string> = {
  "22": "Z1",
  "29": "Z1",
  "35": "Z1",
  "56": "Z1",
  "44": "Z2",
  "49": "Z2",
  "53": "Z2",
  "38": "Z3",
  "73": "Z3",
  "74": "Z3",
  "2A": "Z4",
  "2B": "Z4",
};

export const DEMO_COMMUNES = [
  { insee: "22093", name: "Loudéac", department: "22", postalCodes: ["22600"], lat: 48.1779, lon: -2.7537 },
  { insee: "22283", name: "Saint-Caradec", department: "22", postalCodes: ["22600"], lat: 48.1946, lon: -2.8422 },
  { insee: "22370", name: "Trévé", department: "22", postalCodes: ["22600"], lat: 48.2122, lon: -2.7906 },
  { insee: "22384", name: "Uzel", department: "22", postalCodes: ["22460"], lat: 48.2797, lon: -2.8406 },
  { insee: "22225", name: "Plémet", department: "22", postalCodes: ["22210"], lat: 48.1760, lon: -2.5937 },
  { insee: "22158", name: "Guerlédan", department: "22", postalCodes: ["22530"], lat: 48.2081, lon: -3.0021 },
  { insee: "22278", name: "Saint-Brieuc", department: "22", postalCodes: ["22000"], lat: 48.5141, lon: -2.7603 },
  { insee: "56178", name: "Pontivy", department: "56", postalCodes: ["56300"], lat: 48.0686, lon: -2.9631 },
  { insee: "35238", name: "Rennes", department: "35", postalCodes: ["35000", "35200", "35700"], lat: 48.1113, lon: -1.6800 },
  { insee: "38185", name: "Grenoble", department: "38", postalCodes: ["38000", "38100"], lat: 45.1885, lon: 5.7245 },
  { insee: "2A004", name: "Ajaccio", department: "2A", postalCodes: ["20000"], lat: 41.9192, lon: 8.7386 },
] as const;
