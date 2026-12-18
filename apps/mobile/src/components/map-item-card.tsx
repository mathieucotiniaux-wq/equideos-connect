import type { MapItem } from "../lib/map";
import { FoalCard } from "./foal-card";
import { HelpCard } from "./help-card";
import { OrderCard } from "./order-card";
import { RelayCard } from "./relay-card";

/** Carte d'une annonce de la carte, quel que soit son service. */
export function MapItemCard({ item }: { item: MapItem }) {
  if (item.service === "relay") return <RelayCard relay={item} />;
  if (item.service === "help") return <HelpCard help={item} />;
  if (item.service === "adopt_my_foal") return <FoalCard foal={item} />;
  return <OrderCard order={item} />;
}
