/**
 * Text de l'app : Nunito par défaut (charte v1), à la graisse demandée. Un style qui fixe déjà sa police
 * (titres en Rubik via font()) est laissé tel quel. Toujours importer Text d'ici, pas de react-native.
 */
import { Platform, Text as RNText, StyleSheet, type TextProps, type TextStyle } from "react-native";
import { font } from "../lib/theme";

export function Text({ style, ...props }: TextProps) {
  const flat = (StyleSheet.flatten(style) ?? {}) as TextStyle;
  if (flat.fontFamily) return <RNText {...props} style={style} />;
  const face = font("Nunito", flat.fontWeight ?? 400);
  if (Platform.OS === "web") return <RNText {...props} style={[face, style]} />;
  const { fontWeight: _ignored, ...rest } = flat;
  return <RNText {...props} style={[rest, face]} />;
}
