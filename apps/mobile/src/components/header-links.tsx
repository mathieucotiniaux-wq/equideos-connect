import { View } from "react-native";
import { EquideosLinkButton, ShareButton } from "./brand";

/** Lien Équidéos et partage, côte à côte, à droite de l'en-tête des écrans de service. */
export function HeaderLinks() {
  return (
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
      <EquideosLinkButton />
      <ShareButton />
    </View>
  );
}
