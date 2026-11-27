"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Crown, Gauge, GitCompare, Leaf, Trash2, Users } from "lucide-react";
import { CrowdBadge } from "@/components/CrowdBadge";
import { EmptyState, Notice, PageHeader, Skeleton, btnPrimary, btnSecondary, card, container, fmtNum } from "@/components/ui";
import { ApiError, apiGet } from "@/lib/client/api";
import { getCompareBasket, setCompareBasket, type CompareItem } from "@/lib/client/recent";
import type { JourneyOption } from "@/lib/journey";
import { formatDistance, formatDuration, istNow, secondsToHHMM } from "@/lib/util";

type CompareResponse = {
  date: string;
  count: number;
  options: JourneyOption[];
  highlights: { fastestId: string | null; leastCrowdedId: string | null; bestOverallId: string | null; reasons: Record<string, string> };
  scoring: { note: string };
};

function CompareView() {
  const sp = useSearchParams();
  const optionsParam = sp.get("options");
  const dateParam = sp.get("date") ?? istNow().date;
  const [keys, setKeys] = useState<string[]>([]);
  const [data, setData] = useState<CompareResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [basket, setBasket] = useState<CompareItem[]>([]);

  useEffect(() => {
    setBasket(getCompareBasket());
  }, []);

  useEffect(() => {
    const fromParam = optionsParam ? optionsParam.split(";").filter(Boolean) : null;
    if (fromParam && fromParam.length > 0) setKeys(fromParam.slice(0, 3));
    else setKeys(getCompareBasket().map((b) => b.id).slice(0, 3));
  }, [optionsParam]);

  useEffect(() => {
    if (keys.length === 0) {
      setData(null);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    apiGet<CompareResponse>("/api/compare", { options: keys.join(";"), date: dateParam }, ctrl.signal)
      .then(setData)
      .catch((e: unknown) => {
        if ((e as Error).name === "AbortError") return;
        setData(null);
        setError(e instanceof ApiError ? e.message : "Comparison could not be loaded.");
      })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [keys, dateParam]);

  const remove = (id: string) => {
    const next = basket.filter((b) => b.id !== id);
    setBasket(next);
    setCompareBasket(next);
    setKeys((k) => k.filter((x) => x !== id));
  };

  const options = data?.options ?? [];
  const highlight = useMemo(() => data?.highlights, [data]);

  const badges = (id: string) => {
    const b: { label: string; icon: React.ReactNode; cls: string; reason: string }[] = [];
    if (highlight?.fastestId === id) b.push({ label: "Fastest Bus", icon: <Gauge size={14} aria-hidden="true" />, cls: "bg-sky-100 text-sky-900", reason: highlight.reasons.fastest });
    if (highlight?.leastCrowdedId === id) b.push({ label: "Least Crowded Bus", icon: <Users size={14} aria-hidden="true" />, cls: "bg-brand-50 text-brand-600", reason: highlight.reasons.leastCrowded });
    if (highlight?.bestOverallId === id) b.push({ label: "Best Overall", icon: <Crown size={14} aria-hidden="true" />, cls: "bg-amber-100 text-amber-900", reason: highlight.reasons.bestOverall });
    return b;
  };

  const rows: { label: string; render: (o: JourneyOption) => React.ReactNode }[] = [
    { label: "Route number", render: (o) => <span className="font-bold text-forest">{o.legs.map((l) => l.routeName).join(" → ")}</span> },
    { label: "Departure", render: (o) => <span>{secondsToHHMM(o.depSec)} at {o.legs[0].board.name}</span> },
    { label: "Arrival", render: (o) => <span>{secondsToHHMM(o.arrSec)} at {o.legs[o.legs.length - 1].alight.name}</span> },
    { label: "Journey duration", render: (o) => formatDuration(o.durationMin) },
    { label: "Distance", render: (o) => (o.distanceM > 0 ? formatDistance(o.distanceM) : "Not available") },
    {
      label: "Intermediate stops",
      render: (o) => (
        <details>
          <summary className="cursor-pointer text-brand-600">{o.legs.reduce((s, l) => s + l.intermediate.length, 0)} stops (show)</summary>
          <div className="mt-2 max-h-40 overflow-auto text-xs leading-relaxed text-slate-600">
            {o.legs.map((l, i) => (
              <p key={i} className="mb-2">
                <span className="font-semibold">Bus {l.routeName}:</span> {l.intermediate.map((s) => s.name).join(" · ") || "none"}
              </p>
            ))}
          </div>
        </details>
      ),
    },
    { label: "Transfers", render: (o) => (o.transfers === 0 ? "Direct (0)" : `${o.transfers} (wait ${formatDuration(o.transfer?.waitMin ?? 0)} at ${o.transfer?.stop.name ?? ""})`) },
    { label: "Crowd level", render: (o) => <CrowdBadge k={o.crowd.key} /> },
    {
      label: "Estimated demand",
      render: (o) =>
        o.crowd.status === "available" ? (
          <span>
            ~{fmtNum(o.crowd.perBus, 1)} passengers per bus · {fmtNum(o.crowd.predictedPassengers, 1)} on the route this hour
          </span>
        ) : (
          <span className="text-slate-500">{o.crowd.reason ?? "Crowd data unavailable"}</span>
        ),
    },
  ];

  return (
    <div className="pb-16">
      <div className={`${container} py-10`}>
        <PageHeader
          eyebrow="Bus comparison"
          title="Compare up to three buses"
          description="Compare timing, duration, distance, transfers and crowd estimates side by side. Highlights explain why each bus is recommended."
        >
          <Link href="/planner" className={btnSecondary}>
            Plan another journey
          </Link>
        </PageHeader>

        {keys.length === 0 && !loading ? (
          <div className="mt-10">
            <EmptyState title="No buses selected yet.">
              <p>Open a search, then use Compare on up to three bus options.</p>
              <Link href="/planner" className={`${btnPrimary} mt-4`}>
                Search buses
              </Link>
            </EmptyState>
          </div>
        ) : null}

        {error ? <div className="mt-6"><Notice tone="error">{error}</Notice></div> : null}
        {loading ? (
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            <Skeleton className="h-64" />
            <Skeleton className="h-64" />
            <Skeleton className="h-64" />
          </div>
        ) : null}

        {data && options.length > 0 ? (
          <>
            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {options.map((o) => (
                <div key={o.id} className={`${card} flex flex-col gap-3`}>
                  <div className="flex flex-wrap gap-2">
                    {badges(o.id).map((b) => (
                      <span key={b.label} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${b.cls}`} title={b.reason}>
                        {b.icon}
                        {b.label}
                      </span>
                    ))}
                    {badges(o.id).length === 0 ? <span className="text-xs text-slate-500">Compared option</span> : null}
                  </div>
                  <p className="text-2xl font-bold text-forest">{o.legs.map((l) => l.routeName).join(" → ")}</p>
                  <p className="text-sm text-slate-600">
                    {secondsToHHMM(o.depSec)} → {secondsToHHMM(o.arrSec)} · {formatDuration(o.durationMin)}
                  </p>
                  <div className="mt-auto flex items-center justify-between gap-2">
                    <CrowdBadge k={o.crowd.key} short />
                    <button type="button" onClick={() => remove(o.id)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-red-600">
                      <Trash2 size={14} aria-hidden="true" /> Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className={`${card} mt-6 overflow-x-auto p-0`}>
              <table className="w-full min-w-[720px] text-left text-sm">
                <caption className="sr-only">Side by side comparison of selected buses</caption>
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <th scope="col" className="w-44 px-5 py-3 font-semibold">Measure</th>
                    {options.map((o) => (
                      <th key={o.id} scope="col" className="px-5 py-3 font-semibold text-forest">
                        Bus {o.legs.map((l) => l.routeName).join(" + ")}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.label} className="border-b border-slate-100 align-top">
                      <th scope="row" className="px-5 py-4 font-semibold text-slate-700">{r.label}</th>
                      {options.map((o) => (
                        <td key={o.id} className="px-5 py-4 text-slate-800">{r.render(o)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <section className={`${card} mt-6`} aria-label="Why these are recommended">
              <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-forest">
                <GitCompare size={18} aria-hidden="true" /> Why each bus is highlighted
              </h2>
              <ul className="mt-4 space-y-3 text-sm leading-relaxed text-slate-700">
                {highlight?.reasons.fastest ? <li><span className="font-semibold">Fastest Bus:</span> {highlight.reasons.fastest}</li> : null}
                {highlight?.reasons.leastCrowded ? <li><span className="font-semibold">Least Crowded Bus:</span> {highlight.reasons.leastCrowded}</li> : null}
                {highlight?.reasons.bestOverall ? <li><span className="font-semibold">Best Overall:</span> {highlight.reasons.bestOverall}</li> : null}
              </ul>
              <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-slate-500">
                <Leaf size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                {data.scoring.note}
              </p>
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}

export default function ComparePage() {
  return (
    <Suspense fallback={<div className={`${container} py-10`}><Skeleton className="h-64" /></div>}>
      <CompareView />
    </Suspense>
  );
}
