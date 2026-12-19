/**
 * Chargement des polices de la charte (Rubik, Nunito), embarquées dans l'app (pas d'appel à Google au lancement).
 * Web : une famille par police avec ses graisses (@font-face). Téléphone : un nom par graisse (voir font() dans theme).
 */
import { Asset } from "expo-asset";
import { useFonts } from "expo-font";
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { Nunito_400Regular } from "@expo-google-fonts/nunito/400Regular";
import { Nunito_600SemiBold } from "@expo-google-fonts/nunito/600SemiBold";
import { Nunito_700Bold } from "@expo-google-fonts/nunito/700Bold";
import { Nunito_800ExtraBold } from "@expo-google-fonts/nunito/800ExtraBold";
import { Rubik_500Medium } from "@expo-google-fonts/rubik/500Medium";
import { Rubik_600SemiBold } from "@expo-google-fonts/rubik/600SemiBold";
import { Rubik_700Bold } from "@expo-google-fonts/rubik/700Bold";

const FACES = [
  ["Nunito", 400, Nunito_400Regular],
  ["Nunito", 600, Nunito_600SemiBold],
  ["Nunito", 700, Nunito_700Bold],
  ["Nunito", 800, Nunito_800ExtraBold],
  ["Rubik", 500, Rubik_500Medium],
  ["Rubik", 600, Rubik_600SemiBold],
  ["Rubik", 700, Rubik_700Bold],
] as const;

function injectWebFaces() {
  if (typeof document === "undefined" || document.getElementById("equideos-fonts")) return;
  const css = FACES.map(([family, weight, mod]) => `@font-face{font-family:"${family}";font-weight:${weight};font-style:normal;font-display:swap;src:url("${Asset.fromModule(mod).uri}") format("truetype");}`).join("\n");
  const style = document.createElement("style");
  style.id = "equideos-fonts";
  style.textContent = css;
  document.head.appendChild(style);
}

/** true quand les polices sont prêtes (sur le web, tout de suite : le texte s'affiche puis la police arrive). */
export function useAppFonts(): boolean {
  const [native] = useFonts(Platform.OS === "web" ? {} : Object.fromEntries(FACES.map(([f, w, mod]) => [`${f}_${NAMES[`${f}${w}`]}`, mod])));
  const [web, setWeb] = useState(Platform.OS !== "web");
  useEffect(() => {
    if (Platform.OS !== "web") return;
    injectWebFaces();
    setWeb(true);
  }, []);
  return Platform.OS === "web" ? web : native;
}

const NAMES: Record<string, string> = {
  Nunito400: "400Regular",
  Nunito600: "600SemiBold",
  Nunito700: "700Bold",
  Nunito800: "800ExtraBold",
  Rubik500: "500Medium",
  Rubik600: "600SemiBold",
  Rubik700: "700Bold",
};
