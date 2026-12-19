import { View } from "react-native";
import { Text } from "./text";
import { colors } from "../lib/theme";

/** Repère d'une commune : pastille de la couleur du service, avec le nombre d'annonces. */
export function MarkerBadge({ count, selected, look }: { count: number; selected: boolean; look: { background: string; text: string; ring: [string, string] | null } }) {
  const size = selected ? 40 : 32;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: look.background,
        borderWidth: look.ring ? 4 : 3,
        borderColor: selected ? colors.ink : "#FFFFFF",
        ...(look.ring && !selected
          ? { borderTopColor: look.ring[0], borderLeftColor: look.ring[0], borderRightColor: look.ring[1], borderBottomColor: look.ring[1] }
          : {}),
        alignItems: "center",
        justifyContent: "center",
        shadowColor: "#000",
        shadowOpacity: 0.25,
        shadowRadius: 3,
        shadowOffset: { width: 0, height: 1 },
        elevation: 3,
      }}
    >
      <Text style={{ color: look.text, fontWeight: "800", fontSize: selected ? 16 : 14 }}>{count}</Text>
    </View>
  );
}
