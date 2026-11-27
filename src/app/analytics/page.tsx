"use client";

import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from "recharts";
import { BarChart3, Database } from "lucide-react";
import { Notice, PageHeader, Stat, card, container, EmptyState, fmtNum, inputCls, labelCls, Skeleton } from "@/components/ui";
import { apiGet } from "@/lib/client/api";
import { CROWD_LEVELS, PEAK_LABEL, type CrowdKey } from "@/lib/crowd-levels";

type CrowdAnalytics = {
  available: boolean;
  messages: string[];
  dataset?: {
    id: number;
    name: string;
    recordCount: number;
    processedAt: string | null;
    totals: {
      totalRows: number;
      validRows: number;
      invalidRows: number;
      duplicateRows: number;
      mappedRows: number;
      unmappedRows: number;
      mappedRoutes: number;
      routesInData: number;
      passengersTotal: number;
      passengersMapped: number;
      dateRange: { from: string; to: string } | null;
      unmappedReasons: Record<string, number>;
      unmappedRoutes: { name: string; rows: number }[];
    };
  };
  gtfs?: { counts: { routes: number; stops: number; trips: number; stopTimes: number } };
  model?: {
    ready: boolean;
    status?: string;
    trainedAt?: string | null;
    trainingRows?: number;
    metrics?: Record<string, unknown>;
    thresholds?: { p50: number; p75: number; p90: number; n: number };
  };
  distribution?: Record<string, number> | null;
  distributionNote?: string;
};

type HourlyResponse = {
  available: boolean;
  message?: string;
  hourly: { hour: number; label: string; passengers: number; records: number; peak: boolean }[];
  daily: { date: string; passengers: number; records: number }[];
  peak?: { passengers: number; share: number; averagePerHour: number };
  offPeak?: { passengers: number; share: number; averagePerHour: number };
  busiestHour?: { label: string; passengers: number };
  totalPassengers?: number;
};

type RoutesResponse = {
  available: boolean;
  message?: string;
  totals?: { routesWithRecords: number; passengers: number; records: number };
  routes: { rank: number; routeId: string; routeName: string; description: string | null; passengers: number; records: number; shareOfTotal: number }[];
};

type ModelMetricBlock = { rows: number; mae: number | null; rmse: number | null; r2: number | null };
type ModelMetrics = {
  split?: Record<string, unknown>;
  validation?: Record<string, ModelMetricBlock>;
  test?: Record<string, ModelMetricBlock>;
};

const METRIC_LABELS: Record<string, string> = {
  model: "Random Forest (this model)",
  baseline_route_hour_mean: "Baseline: route-hour training mean",
  baseline_network_hour_mean: "Baseline: network hour mean",
};

export default function AnalyticsPage() {
  const [summary, setSummary] = useState<CrowdAnalytics | null>(null);
  const [date, setDate] = useState("");
  const [routeId, setRouteId] = useState("");
  const [period, setPeriod] = useState<"all" | "peak" | "offpeak">("all");
  const [hourly, setHourly] = useState<HourlyResponse | null>(null);
  const [routes, setRoutes] = useState<RoutesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<CrowdAnalytics>("/api/crowd/analytics")
      .then(setSummary)
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    const params = { date: date || undefined, routeId: routeId || undefined };
    apiGet<HourlyResponse>("/api/analytics/hourly", params)
      .then(setHourly)
      .catch((e: Error) => setError(e.message));
  }, [date, routeId]);

  useEffect(() => {
    apiGet<RoutesResponse>("/api/analytics/routes", { date: date || undefined, period, limit: 15 })
      .then(setRoutes)
      .catch((e: Error) => setError(e.message));
  }, [date, period]);

  const routeOptions = useMemo(() => {
    if (!routes?.routes) return [];
    return routes.routes;
  }, [routes]);

  const available = Boolean(summary?.available && hourly?.available);
  const metrics = (summary?.model?.metrics ?? null) as ModelMetrics | null;
  const distributionData = summary?.distribution
    ? (Object.keys(CROWD_LEVELS) as CrowdKey[])
        .filter((k) => k !== "unavailable")
        .map((k) => ({ name: CROWD_LEVELS[k].short, value: summary.distribution?.[k] ?? 0, key: k }))
    : [];
  const totals = summary?.dataset?.totals;
  const dailyChartData = (hourly?.daily ?? []).filter(
    (d) => !date || d.date === date
  );

  return (
    <div className="pb-16">
      <div className={`${container} py-10`}>
        <PageHeader
          eyebrow="Analytics"
          title="Transport demand analytics"
          description="Charts are calculated from the processed e-ticketing dataset. Nothing on this page is hard-coded."
        />

        {error ? <div className="mt-6"><Notice tone="error">{error}</Notice></div> : null}

        {!summary ? (
          <div className="mt-8 grid gap-4 md:grid-cols-4">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
        ) : !summary.available ? (
          <div className="mt-8 space-y-4">
            <EmptyState title="E-ticketing dataset not uploaded">
              <p>Passenger demand analytics appear after an official e-ticketing dataset is uploaded, validated and processed in the Admin Dashboard.</p>
            </EmptyState>
            {summary.messages?.length ? <Notice tone="info">{summary.messages.join(" · ")}</Notice> : null}
          </div>
        ) : (
          <>
            <section className={`${card} mt-8 grid gap-4 lg:grid-cols-3`} aria-label="Filters">
              <div>
                <label htmlFor="an-date" className={labelCls}>Service date</label>
                <select id="an-date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls}>
                  <option value="">All dates ({summary.dataset?.totals.dateRange?.from ?? ""} to {summary.dataset?.totals.dateRange?.to ?? ""})</option>
                  {(hourly?.daily ?? []).map((d) => (
                    <option key={d.date} value={d.date}>{d.date}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="an-route" className={labelCls}>Route</label>
                <select id="an-route" value={routeId} onChange={(e) => setRouteId(e.target.value)} className={inputCls}>
                  <option value="">All routes</option>
                  {routeOptions.map((r) => (
                    <option key={r.routeId} value={r.routeId}>{r.routeName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="an-period" className={labelCls}>Time period</label>
                <select id="an-period" value={period} onChange={(e) => setPeriod(e.target.value as "all" | "peak" | "offpeak")} className={inputCls}>
                  <option value="all">All hours</option>
                  <option value="peak">Peak hours ({PEAK_LABEL})</option>
                  <option value="offpeak">Off-peak hours</option>
                </select>
              </div>
            </section>

            <section className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4" aria-label="Dataset totals">
              <Stat label="Records processed" value={fmtNum(totals?.totalRows)} hint={summary.dataset?.name} />
              <Stat label="Valid records" value={fmtNum(totals?.validRows)} hint={`Invalid ${fmtNum(totals?.invalidRows)} · Duplicates ${fmtNum(totals?.duplicateRows)}`} />
              <Stat label="Mapped to GTFS" value={fmtNum(totals?.mappedRows)} hint={`Unmapped ${fmtNum(totals?.unmappedRows)} (see Admin)`} />
              <Stat label="Routes with records" value={fmtNum(routes?.totals?.routesWithRecords ?? totals?.mappedRoutes)} hint={`Official bus routes loaded: ${fmtNum(summary.gtfs?.counts.routes)}`} />
            </section>

            <section className="mt-6 grid gap-6 xl:grid-cols-2">
              <div className={card}>
                <h2 className="text-lg font-semibold text-forest">Hourly ticket demand</h2>
                <p className="text-xs text-slate-500">
                  Passengers by hour of day. Peak share {hourly?.peak ? `${(hourly.peak.share * 100).toFixed(1)}%` : "-"} · Busiest hour {hourly?.busiestHour?.label ?? "-"}
                </p>
                <div className="mt-4 h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={hourly?.hourly ?? []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={2} />
                      <YAxis tick={{ fontSize: 11 }} width={60} />
                      <Tooltip formatter={(v) => [fmtNum(Number(v)), "Passengers"]} />
                      <Bar dataKey="passengers" radius={[5, 5, 0, 0]}>
                        {(hourly?.hourly ?? []).map((h) => (
                          <Cell key={h.hour} fill={h.peak ? "#15803d" : "#86efac"} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <p className="mt-2 text-xs text-slate-500">Dark bars: peak hours. Light bars: off-peak hours.</p>
              </div>

              <div className={card}>
                <h2 className="text-lg font-semibold text-forest">Daily ticket demand</h2>
                <p className="text-xs text-slate-500">Passengers per service day in the processed dataset.</p>
                <div className="mt-4 h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={dailyChartData}
                      margin={{ top: 15, right: 15, left: 5, bottom: 5 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 10 }}
                        tickFormatter={(value) => value.slice(5)}
                      />
                      <YAxis tick={{ fontSize: 11 }} width={60} />
                      <Tooltip
                        labelFormatter={(label) => `Service date: ${label}`}
                        formatter={(value) => [
                          `${fmtNum(Number(value))} passengers`,
                          "Ticket demand",
                        ]}
                      />
                      <Line
                        type="monotone"
                        dataKey="passengers"
                        name="Passengers"
                        stroke="#16a34a"
                        strokeWidth={2.5}
                        dot={
                          date
                            ? {
                                r: 8,
                                fill: "#16a34a",
                                stroke: "#ffffff",
                                strokeWidth: 3,
                              }
                            : false
                        }
                        activeDot={{
                          r: 9,
                          fill: "#15803d",
                          stroke: "#ffffff",
                          strokeWidth: 3,
                        }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                {date && dailyChartData.length > 0 ? (
                  <p className="mt-2 text-sm font-medium text-forest">
                    Selected date: {date} · Passenger demand: {fmtNum(dailyChartData[0].passengers)}
                  </p>
                ) : null}
              </div>

              <div className={card}>
                <h2 className="text-lg font-semibold text-forest">Highest-demand routes</h2>
                <p className="text-xs text-slate-500">Top routes by passenger volume for the selected filters ({period === "all" ? "all hours" : period === "peak" ? "peak hours" : "off-peak hours"}).</p>
                <div className="mt-4 h-96">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={(routes?.routes ?? []).slice(0, 12)} layout="vertical" margin={{ left: 10, right: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                      <XAxis type="number" tick={{ fontSize: 11 }} />
                      <YAxis type="category" dataKey="routeName" tick={{ fontSize: 11 }} width={70} />
                      <Tooltip formatter={(v) => [fmtNum(Number(v)), "Passengers"]} />
                      <Bar dataKey="passengers" fill="#0f3d2e" radius={[0, 5, 5, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className={card}>
                <h2 className="text-lg font-semibold text-forest">Peak vs off-peak</h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div className="rounded-xl bg-brand-50 p-5">
                    <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Peak hours</p>
                    <p className="mt-2 text-2xl font-bold text-forest">{fmtNum(hourly?.peak?.passengers)}</p>
                    <p className="text-sm text-slate-600">{hourly?.peak ? `${(hourly.peak.share * 100).toFixed(1)}% of passengers · ${fmtNum(hourly.peak.averagePerHour)} per hour` : "-"}</p>
                    <p className="mt-2 text-xs text-slate-500">{PEAK_LABEL}</p>
                  </div>
                  <div className="rounded-xl bg-slate-100 p-5">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Off-peak hours</p>
                    <p className="mt-2 text-2xl font-bold text-forest">{fmtNum(hourly?.offPeak?.passengers)}</p>
                    <p className="text-sm text-slate-600">{hourly?.offPeak ? `${(hourly.offPeak.share * 100).toFixed(1)}% of passengers · ${fmtNum(hourly.offPeak.averagePerHour)} per hour` : "-"}</p>
                  </div>
                </div>
                <div className="mt-6">
                  <h3 className="text-sm font-semibold text-forest">Crowd prediction distribution</h3>
                  {distributionData.length > 0 ? (
                    <div className="mt-3 h-52">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={distributionData}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                          <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                          <YAxis tick={{ fontSize: 11 }} width={60} />
                          <Tooltip formatter={(v) => [fmtNum(Number(v)), "Route-hours"]} />
                          <Bar dataKey="value" radius={[5, 5, 0, 0]}>
                            {distributionData.map((d) => (
                              <Cell key={d.key} fill={CROWD_LEVELS[d.key].ring} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <Notice tone="warn">Crowd prediction model not trained. The category distribution appears after training.</Notice>
                  )}
                  {summary.distributionNote && distributionData.length > 0 ? (
                    <p className="mt-2 text-xs text-slate-500">{summary.distributionNote}</p>
                  ) : null}
                </div>
              </div>
            </section>

            <section className={`${card} mt-6`} aria-label="Model evaluation">
              <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-forest">
                <BarChart3 size={18} aria-hidden="true" /> Crowd model evaluation
              </h2>
              {summary.model?.ready && metrics?.test ? (
                <>
                  <p className="mt-1 text-xs text-slate-500">
                    Trained {summary.model.trainedAt ? new Date(summary.model.trainedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : ""} on {fmtNum(summary.model.trainingRows)} sampled route-hour rows. Evaluated on later, unseen service days (time-aware split).
                  </p>
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[600px] text-left text-sm">
                      <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="py-2.5 pr-4 font-semibold">Model</th>
                          <th className="py-2.5 pr-4 font-semibold">Test MAE</th>
                          <th className="py-2.5 pr-4 font-semibold">Test RMSE</th>
                          <th className="py-2.5 pr-4 font-semibold">Test R²</th>
                          <th className="py-2.5 font-semibold">Validation MAE</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(["model", "baseline_route_hour_mean", "baseline_network_hour_mean"] as const).map((k) => {
                          const t = metrics.test?.[k];
                          const v = metrics.validation?.[k];
                          return (
                            <tr key={k} className="border-b border-slate-100">
                              <td className="py-3 pr-4 font-medium text-slate-800">{METRIC_LABELS[k]}</td>
                              <td className="py-3 pr-4">{t?.mae ?? "-"}</td>
                              <td className="py-3 pr-4">{t?.rmse ?? "-"}</td>
                              <td className="py-3 pr-4">{t?.r2 ?? "-"}</td>
                              <td className="py-3">{v?.mae ?? "-"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-3 text-xs text-slate-500">
                    Test rows: {fmtNum(metrics.test?.model?.rows)}. Lower MAE and RMSE are better; higher R² is better. Metrics are computed from the processed data, not estimated.
                  </p>
                </>
              ) : (
                <div className="mt-4">
                  <Notice tone="warn">Crowd prediction model not trained. Train it from the Admin Dashboard after processing e-ticketing records.</Notice>
                </div>
              )}
            </section>

            <p className="mt-6 flex items-center gap-2 text-xs text-slate-500">
              <Database size={13} aria-hidden="true" />
              Ticket sales are not the same as onboard occupancy. Peak hours and demand describe passenger ticketing, not measured load.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
