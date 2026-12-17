/** Carte mobile (iOS, Android) : MapLibre natif. Nécessite une version de développement de l'app (pas Expo Go). */
import { Camera, Map, Marker, type StyleSpecification } from "@maplibre/maplibre-react-native";
import { Pressable } from "react-native";
import { IGN_STYLE, type OrdersMapProps } from "../lib/map";
import { MarkerBadge } from "./map-marker";

export function OrdersMap({ initialBounds, groups, selectedKey, onSelect, onBoundsChange }: OrdersMapProps) {
  return (
    <Map
      style={{ flex: 1 }}
      mapStyle={IGN_STYLE as unknown as StyleSpecification}
      logo={false}
      attribution
      onPress={() => onSelect(null)}
      onRegionDidChange={(e) => onBoundsChange(e.nativeEvent.bounds)}
    >
      <Camera initialViewState={{ bounds: initialBounds, padding: { top: 24, right: 24, bottom: 24, left: 24 } }} minZoom={5} maxZoom={13} />
      {groups.map((g) => (
        <Marker key={g.key} id={g.key} lngLat={[g.lon, g.lat]} anchor="center">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${g.commune} : ${g.items.length} commande${g.items.length > 1 ? "s" : ""} groupée${g.items.length > 1 ? "s" : ""}`}
            hitSlop={8}
            onPress={() => onSelect(g.key)}
          >
            <MarkerBadge count={g.items.length} selected={g.key === selectedKey} />
          </Pressable>
        </Marker>
      ))}
    </Map>
  );
}
