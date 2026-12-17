import { Text, View } from "react-native";
import { colors } from "../lib/theme";

/** Repère d'une commune : pastille orange (Commander ensemble) avec le nombre de commandes. */
export function MarkerBadge({ count, selected }: { count: number; selected: boolean }) {
  const size = selected ? 40 : 32;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: colors.orange,
        borderWidth: 3,
        borderColor: selected ? colors.ink : "#FFFFFF",
        alignItems: "center",
        justifyContent: "center",
        shadowColor: "#000",
        shadowOpacity: 0.25,
        shadowRadius: 3,
        shadowOffset: { width: 0, height: 1 },
        elevation: 3,
      }}
    >
      <Text style={{ color: colors.ink, fontWeight: "800", fontSize: selected ? 16 : 14 }}>{count}</Text>
    </View>
  );
}
