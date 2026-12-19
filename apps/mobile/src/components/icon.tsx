/** Picto Phosphor (MIT) : « regular » pour l'interface, « fill » pour un onglet actif ou un picto de service. */
import Svg, { Path } from "react-native-svg";
import { ICON_PATHS, type IconName } from "./icon-paths";

export type { IconName };

export function Icon({ name, size = 22, color, weight = "regular" }: { name: IconName; size?: number; color: string; weight?: "regular" | "fill" }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 256 256" fill={color} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
      {ICON_PATHS[name][weight].map((d, i) => (
        <Path key={i} d={d} />
      ))}
    </Svg>
  );
}
