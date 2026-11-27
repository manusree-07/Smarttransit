"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowDownUp, CalendarDays, Clock, Crosshair, History, LocateFixed, MapPinned, Sparkles } from "lucide-react";
import { LocationField } from "@/components/LocationField";
import { PageHeader, Notice, btnPrimary, btnSecondary, card, container, inputCls, labelCls } from "@/components/ui";
import { apiGet } from "@/lib/client/api";
import { useGeolocation } from "@/lib/client/use-geolocation";
import {
  getRecentSearches,
  placeKey,
  placeParam,
  pushRecentPlace,
  pushRecentSearch,
  type Place,
  type RecentSearch,
} from "@/lib/client/recent";
import type { StopHit } from "@/lib/stops";
import type { MapLine, MapMarker } from "@/components/LiveMap";
import { haversineM, istNow, isValidDate, isValidTime } from "@/lib/util";

const LiveMap = dynamic(() => import("@/components/LiveMap"), {
  ssr: false,
  loading: () => <div className="skeleton h-[420px] w-full rounded-2xl" aria-label="Loading map" />,
});

type Featured = { label: string; stop: StopHit };

export default function PlannerPage() {
  const router = useRouter();
  const today = useMemo(() => istNow(), []);
  const geo = useGeolocation({ auto: true });
  const [from, setFrom] = useState<Place | null>(null);
  const [to, setTo] = useState<Place | null>(null);
  const [date, setDate] = useState(today.date);
  const [time, setTime] = useState(today.time);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [featured, setFeatured] = useState<Featured[]>([]);
  const [recent, setRecent] = useState<RecentSearch[]>([]);
  const [pickFor, setPickFor] = useState<"from" | "to" | null>(null);
  const [pickInfo, setPickInfo] = useState<string | null>(null);
  const [geoBusy, setGeoBusy] = useState(false);
  const [nearby, setNearby] = useState<StopHit[]>([]);
  const lastFix = useRef<{ lat: number; lon: number } | null>(null);

  useEffect(() => {
    setRecent(getRecentSearches());
    apiGet<{ featured: Featured[] }>("/api/locations")
      .then((d) => setFeatured(d.featured))
      .catch(() => setFeatured([]));
  }, []);

  const resolveAddress = useCallback((lat: number, lon: number) => {
    setGeoBusy(true);
    apiGet<{ shortAddress: string | null; address: string | null }>("/api/geocode/reverse", { lat, lon })
      .then((r) => {
        const label = r.shortAddress || r.address || "Current location";
        setFrom((cur) =>
          cur && cur.kind === "geo" && Math.abs(cur.lat - lat) < 0.0005 && Math.abs(cur.lon - lon) < 0.0005
            ? { ...cur, label }
            : cur,
        );
      })
      .catch(() => undefined)
      .finally(() => setGeoBusy(false));
  }, []);

  // Automatic pickup from GPS (only while the pickup is empty or still the GPS pickup)
  useEffect(() => {
    if (geo.status !== "granted" || geo.lat === undefined || geo.lon === undefined) return;
    const lat = geo.lat;
    const lon = geo.lon;
    const prev = lastFix.current;
    if (prev && haversineM(prev.lat, prev.lon, lat, lon) < 25) return;
    lastFix.current = { lat, lon };
    setFrom((cur) =>
      cur === null || cur.kind === "geo"
        ? { kind: "geo", lat, lon, label: cur?.kind === "geo" ? cur.label : "Current location" }
        : cur,
    );
    if (!prev || haversineM(prev.lat, prev.lon, lat, lon) >= 150) resolveAddress(lat, lon);
  }, [geo.status, geo.lat, geo.lon, resolveAddress]);

  // Nearby bus stops around the pickup for the map
  useEffect(() => {
    if (!from) {
      setNearby([]);
      return;
    }
    const lat = from.kind === "geo" ? from.lat : from.lat ?? 0;
    const lon = from.kind === "geo" ? from.lon : from.lon ?? 0;
    if (!lat || !lon) return;
    apiGet<{ results: StopHit[] }>("/api/stops/search", { near: `${lat},${lon}`, radius: 700, limit: 25 })
      .then((d) => setNearby(d.results))
      .catch(() => setNearby([]));
  }, [from]);

  const useCurrentLocation = () => {
    if (geo.status === "granted" && geo.lat !== undefined && geo.lon !== undefined) {
      const lat = geo.lat;
      const lon = geo.lon;
      lastFix.current = { lat, lon };
      setFrom({ kind: "geo", lat, lon, label: "Current location" });
      resolveAddress(lat, lon);
    } else {
      geo.request();
    }
  };

  const onMapPick = async (lat: number, lon: number) => {
    if (!pickFor) return;
    setPickInfo("Finding the nearest bus stop…");
    try {
      const d = await apiGet<{ results: StopHit[] }>("/api/stops/search", { near: `${lat},${lon}`, radius: 450, limit: 1 });
      const s = d.results[0];
      if (!s) {
        setPickInfo("No bus stop with service within 450 m of that point. Tap closer to a road with bus stops.");
        return;
      }
      const place: Place = { kind: "stop", stopId: s.id, label: s.name, lat: s.lat, lon: s.lon };
      if (pickFor === "from") setFrom(place);
      else setTo(place);
      setPickInfo(`Selected ${s.name}, ${s.distanceM ?? 0} m from the tapped point.`);
      setPickFor(null);
    } catch {
      setPickInfo("Could not look up bus stops right now. Please try again.");
    }
  };

  const applyFeatured = (f: Featured) => {
    const place: Place = { kind: "stop", stopId: f.stop.id, label: f.stop.name, lat: f.stop.lat, lon: f.stop.lon };
    if (!from) setFrom(place);
    else setTo(place);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const err: Record<string, string> = {};
    if (!from) err.from = "Choose a pickup point: search a bus stop, use your current location, or pick on the map.";
    if (!to) err.to = "Choose a destination: search a bus stop or pick on the map.";
    if (from && to && placeKey(from) === placeKey(to)) err.to = "Pickup and destination must be different.";
    if (!isValidDate(date)) err.date = "Choose a valid travel date.";
    else if (date < today.date) err.date = "The travel date cannot be in the past.";
    if (!isValidTime(time)) err.time = "Choose a valid departure time.";
    setErrors(err);
    if (Object.keys(err).length > 0 || !from || !to) return;
    pushRecentPlace(from);
    pushRecentPlace(to);
    pushRecentSearch({ from, to, date, time });
    const q = new URLSearchParams({
      from: placeParam(from),
      to: placeParam(to),
      fromLabel: from.label,
      toLabel: to.label,
      date,
      time,
    });
    router.push(`/results?${q.toString()}`);
  };

  const swap = () => {
    setFrom(to);
    setTo(from);
    setErrors({});
  };

  const markers: MapMarker[] = [];
  if (geo.status === "granted" && geo.lat !== undefined && geo.lon !== undefined) {
    markers.push({ id: "user", lat: geo.lat, lon: geo.lon, kind: "user", title: "You are here", subtitle: geo.accuracy ? `Accuracy about ${Math.round(geo.accuracy)} m` : undefined });
  }
  if (from) markers.push({ id: "from", lat: from.kind === "geo" ? from.lat : from.lat ?? 0, lon: from.kind === "geo" ? from.lon : from.lon ?? 0, kind: "pickup", title: "Pickup", subtitle: from.label });
  if (to) markers.push({ id: "to", lat: to.kind === "geo" ? to.lat : to.lat ?? 0, lon: to.kind === "geo" ? to.lon : to.lon ?? 0, kind: "destination", title: "Destination", subtitle: to.label });
  for (const s of nearby) markers.push({ id: `stop-${s.id}`, lat: s.lat, lon: s.lon, kind: "stop", title: s.name, subtitle: `${s.routes} bus routes` });
  const lines: MapLine[] = [];
  const validMarkers = markers.filter((m) => Number.isFinite(m.lat) && Number.isFinite(m.lon) && m.lat !== 0);
  const accuracy = geo.status === "granted" && geo.lat !== undefined && geo.lon !== undefined ? { lat: geo.lat, lon: geo.lon, radius: geo.accuracy ?? 30 } : null;
  const center: [number, number] | undefined = validMarkers.find((m) => m.kind === "pickup")
    ? [validMarkers.find((m) => m.kind === "pickup")!.lat, validMarkers.find((m) => m.kind === "pickup")!.lon]
    : undefined;

  const gpsMessage = (() => {
    switch (geo.status) {
      case "requesting":
        return <Notice tone="info">Detecting your location. Allow access when your browser asks, or search for a stop below.</Notice>;
      case "granted":
        return geo.accuracy && geo.accuracy > 300 ? (
          <Notice tone="warn">
            Approximate location (about ±{Math.round(geo.accuracy)} m). Please confirm the pickup stop before searching.
          </Notice>
        ) : (
          <Notice tone="success">
            Using your current location as the pickup{geo.accuracy ? ` (accuracy about ±${Math.round(geo.accuracy)} m)` : ""}. Your location is used only to suggest nearby bus stops and is not stored.
          </Notice>
        );
      case "denied":
      case "unavailable":
      case "error":
        return <Notice tone="warn">{geo.message}</Notice>;
      default:
        return null;
    }
  })();

  return (
    <div className="pb-16">
      <div className={`${container} py-10`}>
        <PageHeader
          eyebrow="Journey planner"
          title="Plan your bus journey"
          description="Choose where you are and where you are going. Direct and connecting buses are listed with timings and crowd estimates."
        />
        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
          <form onSubmit={submit} noValidate className={`${card} animate-fade-up space-y-5`} aria-label="Journey search form">
            {gpsMessage}
            <div className="relative">
              <LocationField
                id="from-input"
                label="From"
                value={from}
                onChange={(p) => {
                  setFrom(p);
                  setErrors((e) => ({ ...e, from: "" }));
                }}
                onUseCurrent={useCurrentLocation}
                currentBusy={geo.status === "requesting" || geoBusy}
                error={errors.from}
                hint={from?.kind === "geo" && geoBusy ? "Finding the address…" : "Current location is the default pickup. You can change it."}
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
              <button
                type="button"
                onClick={swap}
                className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-forest ring-1 ring-forest/15 transition hover:bg-forest/5"
                aria-label="Swap pickup and destination"
              >
                <ArrowDownUp size={16} aria-hidden="true" /> Swap
              </button>
              <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
            </div>
            <LocationField
              id="to-input"
              label="To"
              value={to}
              onChange={(p) => {
                setTo(p);
                setErrors((e) => ({ ...e, to: "" }));
              }}
              error={errors.to}
              placeholder="Search a destination bus stop or place"
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="date-input" className={labelCls}>
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays size={15} aria-hidden="true" /> Travel date
                  </span>
                </label>
                <input
                  id="date-input"
                  type="date"
                  min={today.date}
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setErrors((x) => ({ ...x, date: "" }));
                  }}
                  className={inputCls}
                  aria-invalid={Boolean(errors.date)}
                />
                {errors.date ? <p className="mt-1.5 text-xs font-medium text-red-600">{errors.date}</p> : null}
              </div>
              <div>
                <label htmlFor="time-input" className={labelCls}>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock size={15} aria-hidden="true" /> Departure time
                  </span>
                </label>
                <input
                  id="time-input"
                  type="time"
                  value={time}
                  onChange={(e) => {
                    setTime(e.target.value);
                    setErrors((x) => ({ ...x, time: "" }));
                  }}
                  className={inputCls}
                  aria-invalid={Boolean(errors.time)}
                />
                {errors.time ? <p className="mt-1.5 text-xs font-medium text-red-600">{errors.time}</p> : null}
              </div>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <button type="submit" className={`${btnPrimary} flex-1 py-3.5 text-base`}>
                <Sparkles size={18} aria-hidden="true" /> Search Buses
              </button>
              <button
                type="button"
                className={btnSecondary}
                onClick={() => setPickFor(pickFor === "from" ? null : "from")}
                aria-pressed={pickFor === "from"}
              >
                <LocateFixed size={16} aria-hidden="true" /> {pickFor === "from" ? "Tap map for pickup" : "Pick pickup on map"}
              </button>
              <button
                type="button"
                className={btnSecondary}
                onClick={() => setPickFor(pickFor === "to" ? null : "to")}
                aria-pressed={pickFor === "to"}
              >
                <MapPinned size={16} aria-hidden="true" /> {pickFor === "to" ? "Tap map for destination" : "Pick destination on map"}
              </button>
            </div>
            {pickFor ? (
              <Notice tone="info">Tap the map near the place you want. The nearest bus stop will be selected.</Notice>
            ) : null}
            {pickInfo ? <Notice tone="info">{pickInfo}</Notice> : null}
          </form>

          <div className="space-y-6">
            <div className={`${card} p-3`}>
              <div className="mb-3 flex items-center justify-between gap-3 px-2 pt-1">
                <h2 className="text-base font-semibold text-forest">Map preview</h2>
                <span className="text-xs text-slate-500">Map © OpenStreetMap contributors</span>
              </div>
              <LiveMap
                height={400}
                markers={validMarkers}
                lines={lines}
                accuracy={accuracy}
                center={center}
                zoom={center ? 14 : 12}
                fitKey={validMarkers.map((m) => m.id).join("|")}
                onMapClick={pickFor ? onMapPick : undefined}
              />
            </div>

            <div className={card}>
              <h2 className="text-base font-semibold text-forest">Popular places</h2>
              <p className="mt-1 text-xs text-slate-500">
                Tap a place to use it as the {from ? "destination" : "pickup"}. Places come from the official stop list.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                {featured.slice(0, 12).map((f) => (
                  <button
                    key={f.label}
                    type="button"
                    onClick={() => applyFeatured(f)}
                    className="rounded-full bg-slate-100 px-3.5 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-brand-50 hover:text-brand-600"
                  >
                    {f.label}
                  </button>
                ))}
                {featured.length === 0 ? <span className="text-sm text-slate-500">Loading places…</span> : null}
              </div>
            </div>

            <div className={card}>
              <div className="flex items-center justify-between">
                <h2 className="inline-flex items-center gap-2 text-base font-semibold text-forest">
                  <History size={16} aria-hidden="true" /> Recent searches
                </h2>
                {recent.length > 0 ? (
                  <button
                    type="button"
                    className="text-xs font-semibold text-slate-500 hover:text-red-600"
                    onClick={() => {
                      localStorage.removeItem("smarttransit.recentSearches");
                      localStorage.removeItem("smarttransit.recentPlaces");
                      setRecent([]);
                    }}
                  >
                    Clear recent
                  </button>
                ) : null}
              </div>
              <ul className="mt-3 space-y-2">
                {recent.slice(0, 5).map((r) => (
                  <li key={r.at}>
                    <button
                      type="button"
                      onClick={() => {
                        setFrom(r.from);
                        setTo(r.to);
                        setDate(r.date >= today.date ? r.date : today.date);
                        setTime(r.time);
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition hover:bg-slate-50"
                    >
                      <span className="min-w-0 truncate text-slate-700">
                        {r.from.label} → {r.to.label}
                      </span>
                      <span className="shrink-0 text-xs text-slate-500">
                        {r.date} {r.time}
                      </span>
                    </button>
                  </li>
                ))}
                {recent.length === 0 ? <li className="text-sm text-slate-500">Your recent searches will appear here.</li> : null}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
