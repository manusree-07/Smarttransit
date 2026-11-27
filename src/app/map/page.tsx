"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Bus, Footprints, LocateFixed, MapPin, Radio, Route as RouteIcon, Search, Timer } from "lucide-react";
import { CrowdBadge } from "@/components/CrowdBadge";
import { Notice, PageHeader, Skeleton, btnPrimary, card, container, inputCls } from "@/components/ui";
import type { MapLine, MapMarker } from "@/components/LiveMap";
import { apiGet } from "@/lib/client/api";
import { useGeolocation } from "@/lib/client/use-geolocation";
import type { StopHit } from "@/lib/stops";
import { CROWD_LEVELS, type CrowdKey } from "@/lib/crowd-levels";
import { formatDistance, haversineM, istNow, secondsToHHMM } from "@/lib/util";

const LiveMap = dynamic(() => import("@/components/LiveMap"), {
  ssr: false,
  loading: () => <div className="skeleton h-[560px] w-full rounded-2xl" aria-label="Loading map" />,
});

type RouteStop = { seq: number; id: string; name: string; lat: number; lon: number; arrival: string; departure: string };
type RouteGeom = {
  routeId: string;
  tripId: string;
  routeName: string;
  routeLongName: string | null;
  headsign: string | null;
  shapeAvailable: boolean;
  shape: [number, number][];
  stops: RouteStop[];
  source: string;
};
type Vehicle = { tripId: string; routeName: string; headsign: string | null; lat: number; lon: number; progressPct: number; nextStop: string; departureAtNext: string };
type VehicleResponse = { vehicles: Vehicle[]; disclaimer: string; lastUpdated: string; realtime: { configured: boolean; status: string } };
type WalkResponse = { available: boolean; geometry: [number, number][]; distanceM?: number; durationMin?: number; message?: string };
type BusesResponse = {
  buses: { tripId: string; departure: string; departureSec: number; headsign: string | null; crowd: { status: string; key: CrowdKey; label: string; perBus: number | null; reason: string | null } }[];
  message: string | null;
};

const ROUTE_COLORS = ["#16a34a", "#2563eb", "#9333ea"];

function parsePoint(v: string): { lat: number; lon: number } | null {
  const m = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(v);
  return m ? { lat: Number(m[1]), lon: Number(m[2]) } : null;
}

function MapView() {
  const sp = useSearchParams();
  const tripIds = (sp.get("trips") ?? "").split(",").filter(Boolean);
  const stopIds = (sp.get("stops") ?? "").split(",").filter(Boolean);
  const fromParam = sp.get("from") ?? "";
  const toParam = sp.get("to") ?? "";
  const fromLabel = sp.get("fromLabel") ?? "Pickup";
  const toLabel = sp.get("toLabel") ?? "Destination";
  const date = sp.get("date") ?? istNow().date;
  const time = sp.get("time") ?? istNow().time;

  const geo = useGeolocation({ auto: true });
  const [manualRoute, setManualRoute] = useState<string | null>(null);
  const [geoms, setGeoms] = useState<RouteGeom[]>([]);
  const [geomError, setGeomError] = useState<string | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehicleMeta, setVehicleMeta] = useState<VehicleResponse | null>(null);
  const [walk, setWalk] = useState<WalkResponse | null>(null);
  const [nearby, setNearby] = useState<StopHit[]>([]);
  const [routeQuery, setRouteQuery] = useState("");
  const [routeHits, setRouteHits] = useState<{ routeId: string; shortName: string; description: string | null }[]>([]);
  const [nextBus, setNextBus] = useState<BusesResponse | null>(null);
  const [focusFit, setFocusFit] = useState(0);
  const [recenter, setRecenter] = useState(0);
  const lastWalkKey = useRef("");

  // Route geometry: GTFS shapes for chosen trips, or a chosen route
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if (manualRoute) {
          const g = await apiGet<RouteGeom>("/api/map/route", { routeId: manualRoute });
          if (alive) setGeoms([g]);
        } else if (tripIds.length > 0) {
          const g = await Promise.all(tripIds.map((t) => apiGet<RouteGeom>("/api/map/route", { tripId: t })));
          if (alive) setGeoms(g);
        } else {
          if (alive) setGeoms([]);
        }
        if (alive) setGeomError(null);
      } catch (e) {
        if (alive) {
          setGeoms([]);
          setGeomError(e instanceof Error ? e.message : "Route geometry could not be loaded.");
        }
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manualRoute, sp.get("trips")]);

  useEffect(() => setFocusFit((v) => v + 1), [geoms]);

  const routeId = manualRoute ?? geoms[0]?.routeId ?? null;

  // Simulated vehicles, refreshed every 15 seconds (labelled as simulated everywhere)
  useEffect(() => {
    if (!routeId) {
      setVehicles([]);
      setVehicleMeta(null);
      return;
    }
    let alive = true;
    const load = () => {
      const now = istNow();
      apiGet<VehicleResponse>("/api/map/vehicles", { routeId, date: now.date, time: now.time })
        .then((d) => {
          if (!alive) return;
          setVehicles(d.vehicles);
          setVehicleMeta(d);
        })
        .catch(() => {
          if (alive) setVehicles([]);
        });
    };
    load();
    const timer = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [routeId]);

  // Nearby bus stops around the user, or around the pickup
  const pickupPoint = parsePoint(fromParam);
  const userPoint = geo.status === "granted" && geo.lat !== undefined && geo.lon !== undefined ? { lat: geo.lat, lon: geo.lon } : null;
  const anchor = userPoint ?? pickupPoint;
  useEffect(() => {
    if (!anchor) return;
    apiGet<{ results: StopHit[] }>("/api/stops/search", { near: `${anchor.lat},${anchor.lon}`, radius: 500, limit: 15 })
      .then((d) => setNearby(d.results))
      .catch(() => setNearby([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor?.lat.toFixed(3), anchor?.lon.toFixed(3)]);

  // Boarding stop coordinates from route geometry
  const firstGeom = geoms[0];
  const boardStopId = stopIds[0] ?? firstGeom?.stops[0]?.id ?? null;
  const boardStop = firstGeom?.stops.find((s) => s.id === boardStopId) ?? null;
  const alightStopId = stopIds[1] ?? null;
  const alightStop = firstGeom?.stops.find((s) => s.id === alightStopId) ?? null;

  // Walking route from the user to the boarding stop (OSRM foot profile)
  const walkKey = userPoint && boardStop ? `${userPoint.lat.toFixed(3)},${userPoint.lon.toFixed(3)}>${boardStop.id}` : "";
  useEffect(() => {
    if (!walkKey || !userPoint || !boardStop || walkKey === lastWalkKey.current) return;
    lastWalkKey.current = walkKey;
    apiGet<WalkResponse>("/api/map/route", {
      mode: "walk",
      from: `${userPoint.lat},${userPoint.lon}`,
      to: `${boardStop.lat},${boardStop.lon}`,
    })
      .then(setWalk)
      .catch(() => setWalk(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walkKey]);

  // Next bus at the boarding stop with its crowd estimate
  useEffect(() => {
    if (!routeId || !boardStopId) return;
    apiGet<BusesResponse>("/api/buses", { routeId, stopId: boardStopId, date, time, limit: 6 })
      .then(setNextBus)
      .catch(() => setNextBus(null));
  }, [routeId, boardStopId, date, time]);

  const searchRoutes = async (q: string) => {
    setRouteQuery(q);
    if (q.trim().length < 1) {
      setRouteHits([]);
      return;
    }
    try {
      const d = await apiGet<{ routes: { routeId: string; shortName: string; description: string | null }[] }>("/api/routes", {
        q: q.trim(),
        limit: 12,
      });
      setRouteHits(d.routes);
    } catch {
      setRouteHits([]);
    }
  };

  const markers: MapMarker[] = [];
  if (userPoint) markers.push({ id: "user", lat: userPoint.lat, lon: userPoint.lon, kind: "user", title: "You are here", subtitle: geo.accuracy ? `Accuracy about ${Math.round(geo.accuracy)} m` : undefined });
  if (pickupPoint) markers.push({ id: "pickup", ...pickupPoint, kind: "pickup", title: "Pickup", subtitle: fromLabel });
  const destPoint = parsePoint(toParam);
  if (destPoint) markers.push({ id: "dest", ...destPoint, kind: "destination", title: "Destination", subtitle: toLabel });
  for (const g of geoms) {
    for (const s of g.stops) {
      if (s.id === boardStopId) markers.push({ id: `b-${g.tripId}-${s.id}`, lat: s.lat, lon: s.lon, kind: "boarding", title: `Board: ${s.name}`, subtitle: `Bus ${g.routeName} at ${s.departure}` });
      else if (s.id === alightStopId) markers.push({ id: `a-${g.tripId}-${s.id}`, lat: s.lat, lon: s.lon, kind: "alight", title: `Alight: ${s.name}`, subtitle: `Bus ${g.routeName} at ${s.arrival}` });
      else markers.push({ id: `s-${g.tripId}-${s.id}`, lat: s.lat, lon: s.lon, kind: "stop", title: s.name, subtitle: `Bus ${g.routeName} · ${s.arrival}` });
    }
  }
  for (const s of nearby) if (!markers.some((m) => m.id === `s-${s.id}`)) markers.push({ id: `n-${s.id}`, lat: s.lat, lon: s.lon, kind: "stop", title: s.name, subtitle: `${s.routes} bus routes · ${s.distanceM ?? 0} m` });
  for (const v of vehicles) markers.push({ id: `v-${v.tripId}`, lat: v.lat, lon: v.lon, kind: "vehicle", title: `Bus ${v.routeName} (simulated)`, subtitle: `Next stop ${v.nextStop} at ${v.departureAtNext}. Simulated position, not live GPS.` });

  const lines: MapLine[] = [];
  geoms.forEach((g, i) => {
    if (g.shape.length > 1) lines.push({ id: `shape-${g.tripId}`, positions: g.shape, color: ROUTE_COLORS[i % ROUTE_COLORS.length], weight: 6 });
  });
  if (walk?.available && walk.geometry.length > 1) lines.push({ id: "walk", positions: walk.geometry, color: "#64748b", weight: 4, dashed: true });

  const fitKey = `${focusFit}|${markers.length}|${lines.length}`;
  const accuracy = userPoint ? { lat: userPoint.lat, lon: userPoint.lon, radius: geo.accuracy ?? 30 } : null;
  const boardCrowd = nextBus?.buses[0]?.crowd ?? null;

  return (
    <div className="pb-16">
      <div className={`${container} py-10`}>
        <PageHeader
          eyebrow="Live map"
          title="Bus routes on the map"
          description="Road-accurate route lines come from the official GTFS shapes. Bus positions are simulated from the timetable and labelled as such."
        >
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setRecenter((v) => v + 1)} className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-forest ring-1 ring-forest/15 hover:bg-forest/5">
              <LocateFixed size={16} aria-hidden="true" /> Recenter
            </button>
            <Link href="/planner" className={btnPrimary}>
              Plan a journey
            </Link>
          </div>
        </PageHeader>

        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 space-y-4">
            <LiveMap
              height={600}
              markers={markers}
              lines={lines}
              accuracy={accuracy}
              center={boardStop ? [boardStop.lat, boardStop.lon] : pickupPoint ? [pickupPoint.lat, pickupPoint.lon] : undefined}
              zoom={boardStop || pickupPoint ? 14 : 12}
              fitKey={fitKey}
              recenterKey={recenter}
            />
            <div className="flex flex-wrap gap-3 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-blue-600" /> You</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-green-600" /> Pickup</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-red-600" /> Destination</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-teal-700" /> Boarding</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-violet-600" /> Alighting</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-1 w-6 rounded bg-green-600" /> Route (GTFS shape)</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-1 w-6 rounded border-b-2 border-dashed border-slate-500" /> Walking (OSRM)</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-[#0b3d91]" /> Simulated bus</span>
            </div>
          </div>

          <aside className="space-y-4" aria-label="Journey information">
            <section className={card}>
              <h2 className="text-base font-semibold text-forest">Journey</h2>
              <dl className="mt-4 space-y-3 text-sm">
                <div className="flex gap-3"><dt className="w-24 shrink-0 text-slate-500">Pickup</dt><dd className="font-medium text-slate-800">{fromLabel}</dd></div>
                <div className="flex gap-3"><dt className="w-24 shrink-0 text-slate-500">Destination</dt><dd className="font-medium text-slate-800">{toLabel}</dd></div>
                <div className="flex gap-3"><dt className="w-24 shrink-0 text-slate-500">Travel</dt><dd className="text-slate-800">{date} · {time}</dd></div>
                {boardStop ? <div className="flex gap-3"><dt className="w-24 shrink-0 text-slate-500">Boarding</dt><dd className="font-medium text-slate-800">{boardStop.name}</dd></div> : null}
                {alightStop ? <div className="flex gap-3"><dt className="w-24 shrink-0 text-slate-500">Alighting</dt><dd className="font-medium text-slate-800">{alightStop.name}</dd></div> : null}
                <div className="flex gap-3">
                  <dt className="w-24 shrink-0 text-slate-500">Walk to stop</dt>
                  <dd className="text-slate-800">
                    {userPoint && boardStop
                      ? walk?.available
                        ? `${formatDistance(walk.distanceM ?? 0)} (about ${walk.durationMin ?? 0} min, road route)`
                        : `${formatDistance(haversineM(userPoint.lat, userPoint.lon, boardStop.lat, boardStop.lon))} straight-line. ${walk?.message ?? "Walking route loading…"}`
                      : "Enable location to see your walk to the stop."}
                  </dd>
                </div>
              </dl>
            </section>

            <section className={card}>
              <h2 className="text-base font-semibold text-forest">Bus and crowd</h2>
              {geoms.length === 0 ? (
                <p className="mt-3 text-sm text-slate-600">Choose a route below, or open a bus option from the search results to see its route.</p>
              ) : (
                geoms.map((g, i) => (
                  <div key={g.tripId} className="mt-3 rounded-xl bg-slate-50 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1 text-sm font-bold text-white" style={{ background: ROUTE_COLORS[i % ROUTE_COLORS.length] }}>
                        <RouteIcon size={14} aria-hidden="true" /> {g.routeName}
                      </span>
                      <span className="text-xs text-slate-500">{g.stops.length} stops</span>
                    </div>
                    <p className="mt-2 text-sm text-slate-700">{g.headsign ? `Towards ${g.headsign}` : g.routeLongName ?? ""}</p>
                    <p className="mt-1 text-xs text-slate-500">{g.shapeAvailable ? "Route drawn from the GTFS shape (road geometry)." : g.source}</p>
                  </div>
                ))
              )}
              {boardStop && boardCrowd ? (
                <div className="mt-4 rounded-xl bg-white p-4 ring-1 ring-black/5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Next bus at {boardStop.name}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-forest">{nextBus?.buses[0]?.departure}</span>
                    <CrowdBadge k={boardCrowd.key} />
                  </div>
                  <p className="mt-2 text-xs text-slate-500">
                    {boardCrowd.status === "available" && boardCrowd.perBus !== null
                      ? `Estimated demand about ${boardCrowd.perBus.toFixed(1)} passengers per bus. Estimate from ticket records, not onboard occupancy.`
                      : boardCrowd.reason ?? "Crowd data unavailable."}
                  </p>
                </div>
              ) : null}
              {geomError ? <div className="mt-3"><Notice tone="warn">{geomError}</Notice></div> : null}
            </section>

            <section className={card}>
              <h2 className="inline-flex items-center gap-2 text-base font-semibold text-forest">
                <Radio size={16} aria-hidden="true" /> Vehicle tracking
              </h2>
              <div className="mt-3">
                <Notice tone="warn">
                  <span className="font-semibold">Simulated, not live GPS.</span> Positions are calculated from the timetable and route shapes. Live GTFS-Realtime needs authorised access, which is not configured here.
                </Notice>
              </div>
              <p className="mt-3 text-xs text-slate-500">
                {vehicleMeta ? `Last updated ${new Date(vehicleMeta.lastUpdated).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })} · ${vehicles.length} simulated buses on route` : "Choose a route to see simulated buses."}
              </p>
            </section>

            {boardStop || alightStop ? null : null}

            <section className={card}>
              <h2 className="text-base font-semibold text-forest">Choose a route</h2>
              <div className="relative mt-3">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} aria-hidden="true" />
                <input
                  type="search"
                  value={routeQuery}
                  onChange={(e) => searchRoutes(e.target.value)}
                  placeholder="Route number, e.g. 534 or 717A"
                  aria-label="Search bus routes"
                  className={`${inputCls} pl-10`}
                />
              </div>
              <ul className="mt-3 max-h-56 space-y-1 overflow-auto">
                {routeHits.map((r) => (
                  <li key={r.routeId}>
                    <button
                      type="button"
                      onClick={() => {
                        setManualRoute(r.routeId);
                        setRouteHits([]);
                        setRouteQuery(r.shortName);
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-brand-50"
                    >
                      <span className="font-semibold text-forest">{r.shortName}</span>
                      <span className="min-w-0 truncate text-xs text-slate-500">{r.description ?? ""}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {manualRoute ? (
                <button type="button" onClick={() => setManualRoute(null)} className="mt-3 text-xs font-semibold text-slate-500 hover:text-forest">
                  Show the route from my search instead
                </button>
              ) : null}
            </section>

            {geoms[0] ? (
              <section className={card}>
                <h2 className="text-base font-semibold text-forest">Stops on {geoms[0].routeName}</h2>
                <ol className="mt-3 max-h-72 space-y-1 overflow-auto text-sm">
                  {geoms[0].stops.map((s) => (
                    <li key={s.id} className={`flex justify-between gap-3 rounded-lg px-2 py-1.5 ${s.id === boardStopId ? "bg-teal-50 font-semibold text-teal-900" : s.id === alightStopId ? "bg-violet-50 font-semibold text-violet-900" : "text-slate-700"}`}>
                      <span className="min-w-0 truncate">{s.seq}. {s.name}</span>
                      <span className="shrink-0 text-xs text-slate-500">{s.departure}</span>
                    </li>
                  ))}
                </ol>
              </section>
            ) : null}
            {!geoms.length && !anchor ? <Notice tone="info">Allow location to see stops near you, or choose a route above.</Notice> : null}
          </aside>
        </div>
      </div>
    </div>
  );
}

export default function MapPage() {
  return (
    <Suspense fallback={<div className={`${container} py-10`}><Skeleton className="h-96" /></div>}>
      <MapView />
    </Suspense>
  );
}
