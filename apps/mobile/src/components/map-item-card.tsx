import type { MapItem } from "../lib/map";
import { OrderCard } from "./order-card";
import { RelayCard } from "./relay-card";

/** Carte d'une annonce de la carte, quel que soit son service. */
export function MapItemCard({ item }: { item: MapItem }) {
  return item.service === "relay" ? <RelayCard relay={item} /> : <OrderCard order={item} />;
}
