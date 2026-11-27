"use client";

import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Clock, Search, Users } from "lucide-react";
import { CrowdBadge } from "@/components/CrowdBadge";
import { Notice, PageHeader, Stat, card, container, fmtNum, inputCls, labelCls, Skeleton, EmptyState } from "@/components/ui";
import { apiGet } from "@/lib/client/api";
import { CROWD_LEVELS, isPeakHour, PEAK_LABEL, type CrowdKey } from "@/lib/crowd-levels";
import { istNow, isValidDate, isValidTime } from "@/lib/util";
import { useSystemStatus, MODEL_LABEL } from "@/lib/client/use-system-status";
import { ModelStatusBadge } from "@/components/ModelStatusBadge";

type HourRow = {
  hour: number;
  peak: boolean;
  available: boolean;
  predictedPassengers: number | null;
  tripsInHour: number;
  perBus: number | null;
  category: CrowdKey;
  categoryLabel: string;
  reason: string | null;
};

type PredictResponse = {
  available: boolean;
  messages?: string[];
  route?: { routeId: string; shortName: string; description?: string | null; longName: string | null };
  selected?: HourRow;
  hourly?: HourRow[];
  hour?: number;
  thresholds?: { p50: number; p75: number; p90: number; n: number };
  note?: string;
  model?: { trainedAt: string | null; trainingRows: number } | null;
};

type RankResponse = {
  available: boolean;
  messages?: string[];
  ranking?: { rank: number; routeId: string; routeName: string; description: string | null; predictedPassengers: number; tripsInHour: number; perBus: number; category: CrowdKey; categoryLabel: string }[];
  peak?: boolean;
};

type RouteDetail = { route: { routeId: string; shortName: string; longName: string | null; description: string | null }; stops: { id: string; name: string; seq: number }[] };
type BusesResponse = {
  buses: { tripId: string; departure: string; departureSec: number; headsign: string | null; crowd: { status: string; key: CrowdKey; label: string; perBus: number | null; reason: string | null; predictedPassengers: number | null } }[];
  message: string | null;
};

export default function CrowdPredictionPage() {
  const now = useMemo(() => istNow(), []);
  const [routeQuery, setRouteQuery] = useState("");
  const [routeHits, setRouteHits] = useState<{ routeId: string; shortName: string; description: string | null }[]>([]);
  const [routeId, setRouteId] = useState<string | null>(null);
  const [routeLabel, setRouteLabel] = useState("");
  const [date, setDate] = useState(now.date);
  const [time, setTime] = useState(now.time);
  const [predict, setPredict] = useState<PredictResponse | null>(null);
  const [ranking, setRanking] = useState<RankResponse | null>(null);
  const [detail, setDetail] = useState<RouteDetail | null>(null);
  const [stopId, setStopId] = useState<string>("");
  const [buses, setBuses] = useState<BusesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const validInput = isValidDate(date) && isValidTime(time);
  const { status: sys, error: sysError } = useSystemStatus();
  const modelReady = sys?.model.state === "ready";

  useEffect(() => {
    if (!validInput || !modelReady) {
      setRanking(null);
      return;
    }
    apiGet<RankResponse>("/api/crowd/predict", { mode: "ranking", date, time, limit: 12 })
      .then(setRanking)
      .catch(() => setRanking(null));
  }, [date, time, validInput, modelReady]);

  useEffect(() => {
    if (!routeId || !validInput || !sys) return;
    let alive = true;
    setLoading(true);
    setError(null);
    apiGet<PredictResponse>("/api/crowd/predict", { routeId, date, time })
      .then((d) => alive && setPredict(d))
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [routeId, date, time, validInput, sys?.model.activeId, sys?.model.state]);

  useEffect(() => {
    if (!routeId) return;
    apiGet<RouteDetail>("/api/routes", { routeId })
      .then((d) => {
        setDetail(d);
        setStopId((cur) => cur || d.stops[0]?.id || "");
      })
      .catch(() => setDetail(null));
  }, [routeId]);

  useEffect(() => {
    if (!routeId || !stopId || !validInput) return;
    apiGet<BusesResponse>("/api/buses", { routeId, stopId, date, time, limit: 20 })
      .then(setBuses)
      .catch(() => setBuses(null));
  }, [routeId, stopId, date, time, validInput]);

  const searchRoutes = async (q: string) => {
    setRouteQuery(q);
    if (!q.trim()) {
      setRouteHits([]);
      return;
    }
    try {
      const d = await apiGet<{ routes: { routeId: string; shortName: string; description: string | null }[] }>("/api/routes", { q: q.trim(), limit: 10 });
      setRouteHits(d.routes);
    } catch {
      setRouteHits([]);
    }
  };

  const chooseRoute = (r: { routeId: string; shortName: string; description: string | null }) => {
    setRouteId(r.routeId);
    setRouteLabel(`${r.shortName}${r.description ? ` · ${r.description}` : ""}`);
    setRouteQuery(r.shortName);
    setRouteHits([]);
    setStopId("");
    setDetail(null);
    setBuses(null);
  };

  const hourly = predict?.hourly ?? [];
  const selected = predict?.selected;

  return (
    <div className="pb-16">
      <div className={`${container} py-10`}>
        <PageHeader
          eyebrow="Crowd prediction"
          title="Predicted crowd by route and hour"
          description="Estimated demand from e-ticketing records for each route and departure hour. These are predictions from ticket sales, not measured onboard occupancy."
        >
          <ModelStatusBadge status={sys} error={sysError} />
        </PageHeader>

        <section className={`${card} mt-8 grid gap-5 lg:grid-cols-[1.3fr_0.7fr_0.7fr]`} aria-label="Prediction inputs">
          <div>
            <label htmlFor="route-search" className={labelCls}>Route</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} aria-hidden="true" />
              <input
                id="route-search"
                type="search"
                value={routeQuery}
                onChange={(e) => searchRoutes(e.target.value)}
                placeholder="Type a route number, e.g. 534 or 73"
                className={`${inputCls} pl-10`}
              />
              {routeHits.length > 0 ? (
                <ul className="absolute z-[50] mt-2 max-h-72 w-full overflow-auto rounded-2xl bg-white py-2 shadow-xl ring-1 ring-black/10">
                  {routeHits.map((r) => (
                    <li key={r.routeId}>
                      <button type="button" onClick={() => chooseRoute(r)} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm hover:bg-brand-50">
                        <span className="font-semibold text-forest">{r.shortName}</span>
                        <span className="min-w-0 truncate text-xs text-slate-500">{r.description ?? ""}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            {routeLabel ? <p className="mt-2 text-xs text-slate-500">Selected: {routeLabel}</p> : null}
          </div>
          <div>
            <label htmlFor="pred-date" className={labelCls}>Travel date</label>
            <input id="pred-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="pred-time" className={labelCls}>Departure time</label>
            <input id="pred-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputCls} />
          </div>
        </section>

        {sys && !modelReady ? (
          <div className="mt-6">
            <Notice tone={sys.model.state === "failed" ? "error" : "warn"}>
              Crowd model status: {MODEL_LABEL[sys.model.state]}. {sys.messages.join(" · ")}. Timetable routes and stops remain available.
            </Notice>
          </div>
        ) : null}
        {sysError ? <div className="mt-6"><Notice tone="error">Model status could not be checked: {sysError}</Notice></div> : null}
        {error ? <div className="mt-6"><Notice tone="error">{error}</Notice></div> : null}

        {!routeId ? (
          <div className="mt-8">
            <EmptyState title="Choose a route to see its predicted crowd.">
              Search above, or review the network ranking below for the selected hour.
            </EmptyState>
          </div>
        ) : loading && !predict ? (
          <div className="mt-8 grid gap-4 md:grid-cols-4">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
        ) : predict && predict.available && selected ? (
          <>
            <section className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4" aria-label="Prediction summary">
              <Stat label="Route" value={predict.route?.shortName ?? "-"} hint={predict.route?.description ?? undefined} />
              <Stat label="Estimated demand (route, hour)" value={`${fmtNum(selected.predictedPassengers, 1)} passengers`} hint={`Scheduled departures this hour: ${selected.tripsInHour}`} />
              <Stat label="Per scheduled bus" value={`${fmtNum(selected.perBus, 1)} passengers`} hint="Estimated boardings per bus this hour" />
              <div className={card}>
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Crowd category</p>
                <div className="mt-3"><CrowdBadge k={selected.category} /></div>
                <p className="mt-3 text-xs text-slate-500">
                  <Clock size={12} className="mr-1 inline" aria-hidden="true" />
                  {String(selected.hour ?? 0).padStart(2, "0")}:00 · {isPeakHour(selected.hour ?? 0) ? "Peak period" : "Off-peak"}
                </p>
              </div>
            </section>

            <section className={`${card} mt-6`} aria-label="Hourly demand">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-forest">Hourly demand for {predict.route?.shortName}</h2>
                  <p className="text-xs text-slate-500">Estimated passengers per route and hour on {date}. Bars are coloured by the per-bus crowd category. Peak periods: {PEAK_LABEL}.</p>
                </div>
              </div>
              <div className="mt-4 h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={hourly.map((h) => ({ hour: `${String(h.hour).padStart(2, "0")}`, value: h.predictedPassengers ?? 0, category: h.category, label: h.categoryLabel, perBus: h.perBus }))}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="hour" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} width={40} />
                    <Tooltip
                      formatter={(v) => [`${fmtNum(Number(v), 1)} passengers`, "Estimated demand"]}
                      labelFormatter={(l) => `${l}:00`}
                    />
                    <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                      {hourly.map((h) => (
                        <Cell key={h.hour} fill={CROWD_LEVELS[h.category].ring} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </>
        ) : predict && !predict.available ? null : null}

        {routeId && detail ? (
          <section className={`${card} mt-6`} aria-label="Upcoming buses">
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-forest">Upcoming buses and their predicted crowd</h2>
                <p className="text-xs text-slate-500">Departures in the next three hours from the selected stop. Every bus is listed, including high-crowd buses.</p>
              </div>
              <div className="md:w-96">
                <label htmlFor="stop-select" className={labelCls}>Boarding stop</label>
                <select id="stop-select" value={stopId} onChange={(e) => setStopId(e.target.value)} className={inputCls}>
                  {detail.stops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.seq}. {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="py-2.5 pr-4 font-semibold">Departure</th>
                    <th className="py-2.5 pr-4 font-semibold">Towards</th>
                    <th className="py-2.5 pr-4 font-semibold">Est. passengers per bus</th>
                    <th className="py-2.5 font-semibold">Crowd</th>
                  </tr>
                </thead>
                <tbody>
                  {(buses?.buses ?? []).map((b) => (
                    <tr key={b.tripId} className="border-b border-slate-100">
                      <td className="py-3 pr-4 font-semibold text-forest">{b.departure}</td>
                      <td className="py-3 pr-4 text-slate-700">{b.headsign ?? "-"}</td>
                      <td className="py-3 pr-4 text-slate-700">{b.crowd.perBus !== null ? fmtNum(b.crowd.perBus, 1) : "-"}</td>
                      <td className="py-3">
                        <CrowdBadge k={b.crowd.key} short />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {buses && buses.buses.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">{buses.message ?? "No departures found for this stop in the next three hours."}</p>
              ) : null}
              {!buses ? <Skeleton className="mt-4 h-24" /> : null}
            </div>
          </section>
        ) : null}

        <section className={`${card} mt-6`} aria-label="Network ranking">
          <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
            <div>
              <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-forest">
                <Users size={18} aria-hidden="true" /> Route-wise comparison at {time}
              </h2>
              <p className="text-xs text-slate-500">Routes with the highest estimated passengers per scheduled bus on {date}.</p>
            </div>
          </div>
          {ranking && ranking.available && ranking.ranking ? (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="py-2.5 pr-4 font-semibold">#</th>
                    <th className="py-2.5 pr-4 font-semibold">Route</th>
                    <th className="py-2.5 pr-4 font-semibold">Per bus</th>
                    <th className="py-2.5 pr-4 font-semibold">Buses this hour</th>
                    <th className="py-2.5 font-semibold">Crowd</th>
                  </tr>
                </thead>
                <tbody>
                  {ranking.ranking.map((r) => (
                    <tr key={r.routeId} className="cursor-pointer border-b border-slate-100 hover:bg-brand-50/50" onClick={() => chooseRoute({ routeId: r.routeId, shortName: r.routeName, description: r.description })}>
                      <td className="py-3 pr-4 text-slate-500">{r.rank}</td>
                      <td className="py-3 pr-4"><span className="font-semibold text-forest">{r.routeName}</span> <span className="text-xs text-slate-500">{r.description ?? ""}</span></td>
                      <td className="py-3 pr-4">{fmtNum(r.perBus, 1)}</td>
                      <td className="py-3 pr-4">{r.tripsInHour}</td>
                      <td className="py-3"><CrowdBadge k={r.category} short /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : !sys ? (
            <p className="mt-4 text-sm text-slate-500">Checking model status…</p>
          ) : !modelReady ? (
            <div className="mt-4">
              <Notice tone="warn">Crowd model status: {MODEL_LABEL[sys.model.state]}. The network ranking appears when the model is Ready.</Notice>
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500">Loading predictions…</p>
          )}
        </section>

        <p className="mt-8 text-xs leading-relaxed text-slate-500">
          Method: a Random Forest regression trained on passengers boarding each route per service day and hour from processed e-ticketing records, validated on later days. Crowd categories use thresholds from the training period (Low up to the 50th percentile, Medium up to the 75th, High up to the 90th, Very High above). Estimates describe ticket demand, not measured onboard occupancy.
        </p>
      </div>
    </div>
  );
}
