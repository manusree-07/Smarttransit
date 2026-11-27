"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useMemo, useState } from "react";
import { Circle, CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet";
import { LocateFixed, Maximize2, Minimize2, Minus, Plus } from "lucide-react";

export type MarkerKind = "user" | "pickup" | "destination" | "stop" | "boarding" | "alight" | "transfer" | "vehicle";

export type MapMarker = {
  id: string;
  lat: number;
  lon: number;
  kind: MarkerKind;
  title: string;
  subtitle?: string;
};

export type MapLine = {
  id: string;
  positions: [number, number][];
  color?: string;
  weight?: number;
  dashed?: boolean;
};

export type LiveMapProps = {
  markers?: MapMarker[];
  lines?: MapLine[];
  accuracy?: { lat: number; lon: number; radius: number } | null;
  center?: [number, number];
  zoom?: number;
  fitKey?: string;
  recenterKey?: number;
  height?: number;
  onMapClick?: (lat: number, lon: number) => void;
  onMarkerClick?: (m: MapMarker) => void;
};

const STYLE: Record<Exclude<MarkerKind, "user" | "stop">, { bg: string; glyph: string; size: number }> = {
  pickup: { bg: "#16a34a", glyph: "P", size: 30 },
  destination: { bg: "#dc2626", glyph: "D", size: 30 },
  boarding: { bg: "#0f766e", glyph: "B", size: 26 },
  alight: { bg: "#7c3aed", glyph: "A", size: 26 },
  transfer: { bg: "#ea580c", glyph: "T", size: 26 },
  vehicle: { bg: "#0b3d91", glyph: "BUS", size: 34 },
};

function markerIcon(m: MapMarker): L.DivIcon {
  if (m.kind === "user") {
    return L.divIcon({
      className: "st-marker",
      iconSize: [40, 40],
      iconAnchor: [20, 20],
      html: `<div style="position:relative;width:40px;height:40px"><span class="pulse-ring" style="position:absolute;left:11px;top:11px;width:18px;height:18px;border-radius:9999px;background:rgba(37,99,235,.35)"></span><span style="position:absolute;left:11px;top:11px;width:18px;height:18px;border-radius:9999px;background:#2563eb;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.3)"></span></div>`,
    });
  }
  if (m.kind === "stop") {
    return L.divIcon({ className: "st-marker", iconSize: [10, 10], iconAnchor: [5, 5], html: "" });
  }
  const s = STYLE[m.kind];
  const radius = m.kind === "vehicle" ? "8px" : "9999px";
  return L.divIcon({
    className: "st-marker",
    iconSize: [s.size, s.size + 8],
    iconAnchor: [s.size / 2, s.size + 4],
    html: `<div style="display:flex;flex-direction:column;align-items:center"><div style="min-width:${s.size}px;height:${s.size}px;padding:0 4px;border-radius:${radius};background:${s.bg};color:#fff;font:700 11px/1 system-ui,sans-serif;display:grid;place-items:center;border:2px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,.25)">${s.glyph}</div></div>`,
  });
}

function FitBounds({
  points,
  fitKey,
  recenterKey,
  userCenter,
}: {
  points: [number, number][];
  fitKey?: string;
  recenterKey?: number;
  userCenter?: [number, number] | null;
}) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 16);
    } else {
      map.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: 16 });
    }
    // Only refit when the caller asks for it (fitKey changes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);
  useEffect(() => {
    if (!recenterKey) return;
    if (userCenter) map.setView(userCenter, 16, { animate: true });
    else if (points.length > 0) map.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: 16 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recenterKey]);
  return null;
}

function ClickCatcher({ onClick }: { onClick?: (lat: number, lon: number) => void }) {
  useMapEvents({
    click(e) {
      onClick?.(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function MapButtons({
  onRecenter,
  fullscreen,
  onToggleFullscreen,
}: {
  onRecenter: () => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
}) {
  const map = useMap();
  const btn =
    "grid h-10 w-10 place-items-center rounded-xl bg-white text-forest shadow-md ring-1 ring-black/10 transition hover:bg-brand-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand/30";
  return (
    <div className="absolute right-3 top-3 z-[500] flex flex-col gap-2">
      <button type="button" className={btn} aria-label="Zoom in" onClick={() => map.zoomIn()}>
        <Plus size={18} />
      </button>
      <button type="button" className={btn} aria-label="Zoom out" onClick={() => map.zoomOut()}>
        <Minus size={18} />
      </button>
      <button type="button" className={btn} aria-label="Recenter map" onClick={onRecenter}>
        <LocateFixed size={18} />
      </button>
      <button type="button" className={btn} aria-label={fullscreen ? "Exit full screen" : "Full screen"} onClick={onToggleFullscreen}>
        {fullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
      </button>
    </div>
  );
}

/** Map built on OpenStreetMap tiles via React Leaflet. Shows user location, stops, routes and markers. */
export default function LiveMap({
  markers = [],
  lines = [],
  accuracy = null,
  center,
  zoom = 13,
  fitKey,
  recenterKey,
  height = 420,
  onMapClick,
  onMarkerClick,
}: LiveMapProps) {
  const [fullscreen, setFullscreen] = useState(false);
  const [localRecenter, setLocalRecenter] = useState(0);

  const points = useMemo(() => {
    const pts: [number, number][] = markers.map((m) => [m.lat, m.lon]);
    for (const l of lines) for (const p of l.positions.slice(0, 600)) pts.push(p);
    return pts;
  }, [markers, lines]);

  const icons = useMemo(() => {
    const map = new Map<string, L.DivIcon>();
    for (const m of markers) map.set(m.id, markerIcon(m));
    return map;
  }, [markers]);

  const initialCenter: [number, number] = center ?? points[0] ?? [28.6139, 77.209];
  const userCenter: [number, number] | null = accuracy ? [accuracy.lat, accuracy.lon] : null;

  return (
    <div
      className={`relative w-full overflow-hidden bg-slate-100 ${fullscreen ? "fixed inset-0 z-[2000] rounded-none" : "rounded-2xl ring-1 ring-black/5"}`}
      style={{ height: fullscreen ? "100dvh" : height }}
    >
      <MapContainer center={initialCenter} zoom={zoom} scrollWheelZoom zoomControl={false} className="h-full w-full">
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          maxZoom={19}
        />
        <FitBounds points={points} fitKey={fitKey ?? String(points.length)} recenterKey={recenterKey ?? localRecenter} userCenter={userCenter} />
        <ClickCatcher onClick={onMapClick} />
        {accuracy ? (
          <Circle
            center={[accuracy.lat, accuracy.lon]}
            radius={Math.max(15, accuracy.radius)}
            pathOptions={{ color: "#2563eb", fillColor: "#3b82f6", fillOpacity: 0.12, weight: 1 }}
          />
        ) : null}
        {lines.map((l) => (
          <Polyline
            key={l.id}
            positions={l.positions}
            pathOptions={{
              color: l.color ?? "#16a34a",
              weight: l.weight ?? 5,
              opacity: 0.9,
              dashArray: l.dashed ? "8 8" : undefined,
            }}
          />
        ))}
        {markers.map((m) =>
          m.kind === "stop" ? (
            <CircleMarker
              key={m.id}
              center={[m.lat, m.lon]}
              radius={5}
              pathOptions={{ color: "#0f3d2e", fillColor: "#ffffff", fillOpacity: 1, weight: 2 }}
              eventHandlers={{ click: () => onMarkerClick?.(m) }}
            >
              <Popup>
                <div className="text-sm">
                  <p className="font-semibold">{m.title}</p>
                  {m.subtitle ? <p className="text-slate-600">{m.subtitle}</p> : null}
                </div>
              </Popup>
            </CircleMarker>
          ) : (
            <Marker
              key={m.id}
              position={[m.lat, m.lon]}
              icon={icons.get(m.id) as L.DivIcon}
              eventHandlers={{ click: () => onMarkerClick?.(m) }}
            >
              <Popup>
                <div className="text-sm">
                  <p className="font-semibold">{m.title}</p>
                  {m.subtitle ? <p className="text-slate-600">{m.subtitle}</p> : null}
                </div>
              </Popup>
            </Marker>
          ),
        )}
        <MapButtons
          onRecenter={() => setLocalRecenter((v) => v + 1)}
          fullscreen={fullscreen}
          onToggleFullscreen={() => setFullscreen((v) => !v)}
        />
      </MapContainer>
    </div>
  );
}
