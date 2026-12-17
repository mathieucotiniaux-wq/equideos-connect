/**
 * Fond de carte : Plan IGN v2 en tuiles raster de la Géoplateforme (service public, sans clé ni compte).
 * Le même style sert sur le web (maplibre-gl) et sur mobile (MapLibre natif).
 */
import type { OrderSummary } from "./types";

export const IGN_ATTRIBUTION = "© IGN – Géoplateforme";

/** Style MapLibre (spécification v8) ; chaque bibliothèque le type avec sa propre version de la spécification. */
export const IGN_STYLE = {
  version: 8,
  sources: {
    planIgn: {
      type: "raster",
      tiles: [
        "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/png",
      ],
      tileSize: 256,
      minzoom: 0,
      maxzoom: 19,
      attribution: IGN_ATTRIBUTION,
    },
  },
  layers: [
    { id: "fond", type: "background", paint: { "background-color": "#F2F1EC" } },
    // Fond en gris : les routes du Plan IGN sont orange, les repères des services doivent ressortir.
    { id: "plan-ign", type: "raster", source: "planIgn", paint: { "raster-saturation": -1, "raster-opacity": 0.9 } },
  ],
} as const;

/** France métropolitaine et Corse, pour un membre sans commune connue. */
export const FRANCE_BOUNDS: Bbox = [-5.3, 41.3, 9.7, 51.2];

/** [ouest, sud, est, nord] */
export type Bbox = [number, number, number, number];

export interface MapGroup {
  key: string;
  commune: string;
  lat: number;
  lon: number;
  items: (OrderSummary & { service: "group_order" })[];
}

export interface MapResponse {
  center: { lat: number; lon: number } | null;
  radiusKm: number;
  groups: MapGroup[];
  truncated: boolean;
}

/** Cadre autour d'un point (le rayon du membre). */
export function bboxAround(lat: number, lon: number, radiusKm: number): Bbox {
  const dLat = radiusKm / 111;
  const dLon = radiusKm / (111 * Math.cos((lat * Math.PI) / 180));
  return [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
}

/** Arrondi et bornage du cadre envoyé à l'API (moins de requêtes, jamais plus grand que la limite serveur). */
export function normalizeBbox([w, s, e, n]: Bbox): Bbox {
  const cx = (w + e) / 2;
  const cy = (s + n) / 2;
  const hw = Math.min((e - w) / 2, 9.9);
  const hh = Math.min((n - s) / 2, 7.4);
  const r = (x: number) => Math.round(x * 100) / 100;
  return [r(cx - hw), r(cy - hh), r(cx + hw), r(cy + hh)];
}

export interface OrdersMapProps {
  /** Cadre initial ; la carte ne se recentre plus ensuite (le membre garde la main). */
  initialBounds: Bbox;
  groups: MapGroup[];
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  onBoundsChange: (bbox: Bbox) => void;
}
