/** Carte web : maplibre-gl, repères en éléments HTML (accessibles au clavier). */
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { IGN_STYLE, markerLabel, markerLook, type Bbox, type OrdersMapProps } from "../lib/map";
import { colors } from "../lib/theme";

export function OrdersMap({ initialBounds, groups, selectedKey, onSelect, onBoundsChange }: OrdersMapProps) {
  const container = useRef<HTMLDivElement | null>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const handlers = useRef({ onSelect, onBoundsChange });
  handlers.current = { onSelect, onBoundsChange };

  useEffect(() => {
    if (!container.current) return;
    const m = new maplibregl.Map({
      container: container.current,
      style: IGN_STYLE as unknown as maplibregl.StyleSpecification,
      bounds: initialBounds as [number, number, number, number],
      fitBoundsOptions: { padding: 24 },
      minZoom: 5,
      maxZoom: 13,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    const emit = () => {
      const b = m.getBounds();
      handlers.current.onBoundsChange([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] as Bbox);
    };
    m.on("moveend", emit);
    m.on("click", (e) => {
      if (!(e.originalEvent.target as HTMLElement).closest?.(".ec-marker")) handlers.current.onSelect(null);
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
    // Le cadre initial ne sert qu'à la création de la carte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    for (const mk of markers.current) mk.remove();
    markers.current = groups.map((g) => {
      const selected = g.key === selectedKey;
      const size = selected ? 40 : 32;
      const el = document.createElement("button");
      el.className = "ec-marker";
      el.type = "button";
      el.textContent = String(g.items.length);
      el.setAttribute("aria-label", markerLabel(g));
      const look = markerLook(g);
      Object.assign(el.style, {
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: "50%",
        background: look.background,
        color: look.text,
        border: `${look.ring ? 4 : 3}px solid ${selected ? colors.ink : "#FFFFFF"}`,
        ...(look.ring && !selected
          ? { borderTopColor: look.ring[0], borderLeftColor: look.ring[0], borderRightColor: look.ring[1], borderBottomColor: look.ring[1] }
          : {}),
        boxShadow: "0 1px 4px rgba(0,0,0,.3)",
        font: `800 ${selected ? 16 : 14}px system-ui, sans-serif`,
        cursor: "pointer",
        padding: "0",
      });
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        handlers.current.onSelect(g.key);
      });
      return new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([g.lon, g.lat]).addTo(m);
    });
  }, [groups, selectedKey]);

  return (
    <View style={{ flex: 1 }}>
      <div ref={container} style={{ position: "absolute", inset: 0 }} />
    </View>
  );
}
