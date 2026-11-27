"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Crown, Gauge, Info, Users } from "lucide-react";
import { CrowdBadge } from "@/components/CrowdBadge";
import { LocationField } from "@/components/LocationField";
import { EmptyState, Notice, PageHeader, Skeleton, btnPrimary, card, container, inputCls, labelCls } from "@/components/ui";
import { ApiError, apiGet } from "@/lib/client/api";
import { placeParam, type Place } from "@/lib/client/recent";
import type { JourneyOption } from "@/lib/journey";
import { formatDistance, formatDuration, istNow, secondsToHHMM } from "@/lib/util";

type Ranked = { option: JourneyOption; score: number; reason: string };
type RecResponse = {
  query: { date: string; time: string };
  origin: { label: string };
  destination: { label: string };
  totalOptions: number;
  directCount: number;
  connectingCount: number;
  message: string | null;
  crowdModelAvailable: boolean;
  recommendations: {
    fastest: Ranked | null;
    leastCrowded: Ranked | null;
    bestOverall: Ranked | null;
    alternatives: Ranked[];
  };
  scoring: { weights: Record<string, number>; note: string; crowdScale: Record<string, number> };
};

function RecCard({ title, icon, ranked, tone }: { title: string; icon: React.ReactNode; ranked: Ranked | null; tone: string }) {
  return (
    <article className={`${card} flex flex-col gap-4`}>
      <div className="flex items-center gap-2">
        <span className={`grid h-10 w-10 place-items-center rounded-xl ${tone}`}>{icon}</span>
        <h2 className="text-lg font-semibold text-forest">{title}</h2>
      </div>
      {ranked ? (
        <>
          <p className="text-3xl font-bold tracking-tight text-forest">{ranked.option.legs.map((l) => l.routeName).join(" → ")}</p>
          <p className="text-sm text-slate-600">
            {secondsToHHMM(ranked.option.depSec)} → {secondsToHHMM(ranked.option.arrSec)} · {formatDuration(ranked.option.durationMin)} ·{" "}
            {ranked.option.transfers === 0 ? "direct" : `${ranked.option.transfers} transfer`}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <CrowdBadge k={ranked.option.crowd.key} />
            {ranked.option.distanceM > 0 ? <span className="text-slate-500">{formatDistance(ranked.option.distanceM)}</span> : null}
          </div>
          <p className="rounded-xl bg-slate-50 p-4 text-sm leading-relaxed text-slate-700">
            <span className="font-semibold text-forest">Why: </span>
            {ranked.reason}
          </p>
          <p className="text-xs text-slate-500">Board at {ranked.option.legs[0].board.name}</p>
        </>
      ) : (
        <p className="text-sm text-slate-500">No option qualifies in this category for the selected search.</p>
      )}
    </article>
  );
}

function RecommendationsView() {
  const sp = useSearchParams();
  const router = useRouter();
  const today = useMemo(() => istNow(), []);
  const from = sp.get("from") ?? "";
  const to = sp.get("to") ?? "";
  const fromLabel = sp.get("fromLabel") ?? "";
  const toLabel = sp.get("toLabel") ?? "";
  const date = sp.get("date") ?? today.date;
  const time = sp.get("time") ?? today.time;

  const [data, setData] = useState<RecResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [fromPlace, setFromPlace] = useState<Place | null>(null);
  const [toPlace, setToPlace] = useState<Place | null>(null);
  const [formDate, setFormDate] = useState(date);
  const [formTime, setFormTime] = useState(time);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!from || !to) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    apiGet<RecResponse>("/api/recommendations", { from, to, fromLabel, toLabel, date, time }, ctrl.signal)
      .then(setData)
      .catch((e: unknown) => {
        if ((e as Error).name === "AbortError") return;
        setData(null);
        setError(e instanceof ApiError ? e.message : "Recommendations could not be loaded.");
      })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [from, to, fromLabel, toLabel, date, time]);

  const submitForm = (e: FormEvent) => {
    e.preventDefault();
    if (!fromPlace || !toPlace) {
      setFormError("Choose both a pickup and a destination.");
      return;
    }
    if (formDate < today.date) {
      setFormError("The travel date cannot be in the past.");
      return;
    }
    const q = new URLSearchParams({
      from: placeParam(fromPlace),
      to: placeParam(toPlace),
      fromLabel: fromPlace.label,
      toLabel: toPlace.label,
      date: formDate,
      time: formTime,
    });
    router.push(`/recommendations?${q.toString()}`);
  };

  const showForm = !from || !to;

  return (
    <div className="pb-16">
      <div className={`${container} py-10`}>
        <PageHeader
          eyebrow="Smart recommendations"
          title="Best bus options for your trip"
          description="Fastest, least crowded and best overall choices, each with the reasons behind it. Scores are transparent and rule-based."
        />

        {showForm ? (
          <form onSubmit={submitForm} className={`${card} mt-8 grid gap-5 lg:grid-cols-2`} noValidate>
            <LocationField id="rec-from" label="From" value={fromPlace} onChange={setFromPlace} />
            <LocationField id="rec-to" label="To" value={toPlace} onChange={setToPlace} />
            <div>
              <label htmlFor="rec-date" className={labelCls}>Travel date</label>
              <input id="rec-date" type="date" min={today.date} value={formDate} onChange={(e) => setFormDate(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label htmlFor="rec-time" className={labelCls}>Departure time</label>
              <input id="rec-time" type="time" value={formTime} onChange={(e) => setFormTime(e.target.value)} className={inputCls} />
            </div>
            {formError ? <div className="lg:col-span-2"><Notice tone="error">{formError}</Notice></div> : null}
            <div className="lg:col-span-2">
              <button type="submit" className={btnPrimary}>Get recommendations</button>
            </div>
          </form>
        ) : null}

        {error ? (
          <div className="mt-8">
            <Notice tone="error">
              {error}{" "}
              <Link href="/planner" className="font-semibold underline">Change the search</Link>
            </Notice>
          </div>
        ) : null}

        {loading ? (
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            <Skeleton className="h-72" />
            <Skeleton className="h-72" />
            <Skeleton className="h-72" />
          </div>
        ) : null}

        {data ? (
          <>
            <p className="mt-6 text-sm text-slate-600">
              {data.origin.label} to {data.destination.label} · {data.query.date} at {data.query.time} · {data.totalOptions} buses ({data.directCount} direct,{" "}
              {data.connectingCount} with a transfer)
            </p>
            {!data.crowdModelAvailable ? (
              <div className="mt-4">
                <Notice tone="info">
                  Crowd prediction model not trained. Recommendations use travel time and transfers only; crowd levels appear as Crowd Data Unavailable.
                </Notice>
              </div>
            ) : null}
            {data.message ? (
              <div className="mt-8">
                <EmptyState title={data.message}>
                  <p>Try a later time or a nearby stop.</p>
                </EmptyState>
              </div>
            ) : (
              <>
                <section className="mt-8 grid gap-5 lg:grid-cols-3" aria-label="Top recommendations">
                  <RecCard title="Fastest Bus" icon={<Gauge size={18} aria-hidden="true" />} ranked={data.recommendations.fastest} tone="bg-sky-100 text-sky-900" />
                  <RecCard title="Least Crowded Bus" icon={<Users size={18} aria-hidden="true" />} ranked={data.recommendations.leastCrowded} tone="bg-brand-50 text-brand-600" />
                  <RecCard title="Best Overall Journey" icon={<Crown size={18} aria-hidden="true" />} ranked={data.recommendations.bestOverall} tone="bg-amber-100 text-amber-900" />
                </section>

                <section className={`${card} mt-8`} aria-label="Alternative routes">
                  <h2 className="text-lg font-semibold text-forest">Alternative routes</h2>
                  <p className="text-xs text-slate-500">Ordered by the overall score (lower is better). Every alternative is a valid timetable journey.</p>
                  <ol className="mt-4 divide-y divide-slate-100">
                    {data.recommendations.alternatives.map((a, i) => (
                      <li key={a.option.id} className="flex flex-col gap-2 py-4 md:flex-row md:items-center md:justify-between">
                        <div className="min-w-0">
                          <p className="font-semibold text-forest">
                            {i + 2}. {a.option.legs.map((l) => l.routeName).join(" → ")}{" "}
                            <span className="text-sm font-normal text-slate-600">
                              {secondsToHHMM(a.option.depSec)} → {secondsToHHMM(a.option.arrSec)} · {formatDuration(a.option.durationMin)}
                            </span>
                          </p>
                          <p className="mt-1 text-sm text-slate-600">{a.reason}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <CrowdBadge k={a.option.crowd.key} short />
                          <span className="text-xs text-slate-500">Score {a.score.toFixed(2)}</span>
                        </div>
                      </li>
                    ))}
                    {data.recommendations.alternatives.length === 0 ? <li className="py-4 text-sm text-slate-500">No other options for this search.</li> : null}
                  </ol>
                </section>
              </>
            )}

            <section className={`${card} mt-8`} aria-label="How the score works">
              <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-forest">
                <Info size={18} aria-hidden="true" /> How the score works
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-700">{data.scoring.note}</p>
              <dl className="mt-4 grid gap-3 sm:grid-cols-4">
                {Object.entries(data.scoring.weights).map(([k, v]) => (
                  <div key={k} className="rounded-xl bg-slate-50 p-4">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{k === "duration" ? "Journey duration" : k === "crowd" ? "Predicted crowd" : k === "transfers" ? "Transfers" : "Walking"}</dt>
                    <dd className="mt-1 text-2xl font-bold text-forest">{Math.round(v * 100)}%</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-4 text-xs text-slate-500">
                Fastest: shortest total time (ties broken by fewer transfers). Least crowded: lowest crowd category among buses with crowd data (ties broken by estimated passengers per bus, then duration).
              </p>
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}

export default function RecommendationsPage() {
  return (
    <Suspense fallback={<div className={`${container} py-10`}><Skeleton className="h-64" /></div>}>
      <RecommendationsView />
    </Suspense>
  );
}
