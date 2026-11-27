"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeftRight, GitCompare, ListFilter, Search, X } from "lucide-react";
import { JourneyCard } from "@/components/JourneyCard";
import { Notice, PageHeader, Skeleton, btnPrimary, btnSecondary, card, container, EmptyState } from "@/components/ui";
import { CROWD_FILTER_OPTIONS, CROWD_LEVELS, SORT_OPTIONS, type CrowdKey } from "@/lib/crowd-levels";
import { ApiError, apiGet } from "@/lib/client/api";
import { getCompareBasket, setCompareBasket, type CompareItem } from "@/lib/client/recent";
import type { JourneyOption } from "@/lib/journey";
import { secondsToHHMM } from "@/lib/util";
import { useSystemStatus } from "@/lib/client/use-system-status";

type SearchResponse = {
  options: JourneyOption[];
  directCount: number;
  connectingCount: number;
  message: string | null;
  windowMin: number;
  highlights: { fastestId: string | null; leastCrowdedId: string | null; bestOverallId: string | null };
  crowdModel: { available: boolean; reason?: string };
  origin: { label: string };
  destination: { label: string };
};

type TypeFilter = "all" | "direct" | "connecting";

/** Ordering key for crowd: available levels 1-4, unavailable last. */
function crowdRank(o: JourneyOption): number {
  return o.crowd.status === "available" ? CROWD_LEVELS[o.crowd.key].rank : 0;
}

function sortOptions(list: JourneyOption[], sort: string): JourneyOption[] {
  const out = [...list];
  switch (sort) {
    case "least_crowded":
      out.sort((a, b) => {
        const ka = a.crowd.status === "available" ? crowdRank(a) : 9;
        const kb = b.crowd.status === "available" ? crowdRank(b) : 9;
        return ka - kb || (a.crowd.perBus ?? 0) - (b.crowd.perBus ?? 0) || a.durationMin - b.durationMin;
      });
      break;
    case "most_crowded":
      out.sort((a, b) => {
        const ka = a.crowd.status === "available" ? crowdRank(a) : -1;
        const kb = b.crowd.status === "available" ? crowdRank(b) : -1;
        return kb - ka || (b.crowd.perBus ?? 0) - (a.crowd.perBus ?? 0) || a.durationMin - b.durationMin;
      });
      break;
    case "fastest":
      out.sort((a, b) => a.arrSec - b.arrSec || a.durationMin - b.durationMin);
      break;
    case "shortest":
      out.sort((a, b) => a.durationMin - b.durationMin || a.transfers - b.transfers);
      break;
    default:
      out.sort((a, b) => a.depSec - b.depSec || a.arrSec - b.arrSec);
  }
  return out;
}

function ResultsView() {
  const sp = useSearchParams();
  const from = sp.get("from") ?? "";
  const to = sp.get("to") ?? "";
  const fromLabel = sp.get("fromLabel") ?? "";
  const toLabel = sp.get("toLabel") ?? "";
  const date = sp.get("date") ?? "";
  const time = sp.get("time") ?? "";

  const [windowMin, setWindowMin] = useState(180);
  const [data, setData] = useState<SearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [crowdFilter, setCrowdFilter] = useState<Set<CrowdKey | "all">>(new Set(["all"]));
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [sort, setSort] = useState("earliest");
  const [basket, setBasket] = useState<CompareItem[]>([]);
  const [compareNote, setCompareNote] = useState<string | null>(null);
  const { status: sys } = useSystemStatus();
  const messages = sys?.messages ?? [];

  useEffect(() => {
    setBasket(getCompareBasket());
  }, []);

  useEffect(() => {
    if (!from || !to || !date || !time) {
      setLoading(false);
      setError("Your search is missing details. Start again from the planner.");
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    apiGet<SearchResponse>(
      "/api/journeys/search",
      { from, to, fromLabel, toLabel, date, time, window: windowMin },
      ctrl.signal,
    )
      .then((d) => setData(d))
      .catch((e: unknown) => {
        if ((e as Error).name === "AbortError") return;
        setData(null);
        setError(e instanceof ApiError ? e.message : "The search could not be completed. Please try again.");
      })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [from, to, fromLabel, toLabel, date, time, windowMin]);

  const visible = useMemo(() => {
    if (!data) return [] as JourneyOption[];
    let list = data.options;
    if (typeFilter !== "all") list = list.filter((o) => o.type === typeFilter);
    if (!crowdFilter.has("all") && crowdFilter.size > 0) list = list.filter((o) => crowdFilter.has(o.crowd.key));
    return sortOptions(list, sort);
  }, [data, typeFilter, crowdFilter, sort]);

  const toggleCrowd = (key: CrowdKey | "all") => {
    setCrowdFilter((prev) => {
      if (key === "all") return new Set(["all"]);
      const next = new Set(prev);
      next.delete("all");
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next.size === 0 ? new Set(["all"]) : next;
    });
  };

  const clearFilters = () => {
    setCrowdFilter(new Set(["all"]));
    setTypeFilter("all");
    setSort("earliest");
  };

  const toggleCompare = (o: JourneyOption) => {
    setCompareNote(null);
    const exists = basket.some((i) => i.id === o.id);
    if (!exists && basket.length >= 3) {
      setCompareNote("You can compare up to three buses. Remove one to add another.");
      return;
    }
    const label = `${o.legs.map((l) => l.routeName).join(" + ")} at ${secondsToHHMM(o.depSec)}`;
    const next = exists ? basket.filter((i) => i.id !== o.id) : [...basket, { id: o.id, label }];
    setBasket(next);
    setCompareBasket(next);
  };

  const tagsFor = (o: JourneyOption): string[] => {
    const t: string[] = [];
    if (data?.highlights.fastestId === o.id) t.push("Fastest");
    if (data?.highlights.leastCrowdedId === o.id) t.push("Least crowded");
    if (data?.highlights.bestOverallId === o.id) t.push("Best overall");
    return t;
  };

  const planHref = `/planner?${new URLSearchParams({ from, to, fromLabel, toLabel, date, time }).toString()}`;
  const recsHref = `/recommendations?${new URLSearchParams({ from, to, fromLabel, toLabel, date, time }).toString()}`;
  const mapHrefFor = (o: JourneyOption) =>
    `/map?${new URLSearchParams({
      trips: o.legs.map((l) => l.tripId).join(","),
      stops: o.legs.flatMap((l) => [l.board.id, l.alight.id]).join(","),
      from,
      to,
      fromLabel,
      toLabel,
      date,
      time,
    }).toString()}`;

  return (
    <div className="pb-28">
      <div className={`${container} py-10`}>
        <PageHeader
          eyebrow="Search results"
          title={data ? `${data.origin.label} to ${data.destination.label}` : "Bus options"}
          description={`Departing ${date} from ${time} · next ${windowMin === 1440 ? "full day" : "3 hours"}`}
        >
          <div className="flex flex-wrap gap-2">
            <Link href={planHref} className={btnSecondary}>
              <ArrowLeftRight size={16} aria-hidden="true" /> Change search
            </Link>
            <Link href={recsHref} className={btnSecondary}>
              Recommendations
            </Link>
          </div>
        </PageHeader>

        {sys && sys.model.state !== "ready" && messages.length > 0 && data ? (
          <div className="mt-6">
            <Notice tone="info">
              {messages.join(" · ")}. Bus timetables are still accurate; crowd levels appear as Crowd Data Unavailable.
            </Notice>
          </div>
        ) : null}

        <section className={`${card} mt-6 space-y-5`} aria-label="Filters and sorting">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 inline-flex items-center gap-1.5 text-sm font-semibold text-forest">
              <ListFilter size={16} aria-hidden="true" /> Crowd
            </span>
            {CROWD_FILTER_OPTIONS.map((opt) => {
              const active = opt.key === "all" ? crowdFilter.has("all") : crowdFilter.has(opt.key);
              return (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleCrowd(opt.key)}
                  className={`rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 transition ${
                    active ? "bg-forest text-white ring-forest" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-forest">Type</span>
              {(["all", "direct", "connecting"] as TypeFilter[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={typeFilter === t}
                  onClick={() => setTypeFilter(t)}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium ring-1 transition ${
                    typeFilter === t ? "bg-brand-50 text-brand-600 ring-brand/40" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {t === "all" ? "All" : t === "direct" ? "Direct" : "One transfer"}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="sort-select" className="text-sm font-semibold text-forest">
                Sort by
              </label>
              <select
                id="sort-select"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
              >
                {SORT_OPTIONS.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => setWindowMin(windowMin === 1440 ? 180 : 1440)}
                className={btnSecondary}
              >
                {windowMin === 1440 ? "Show next 3 hours" : "Show full day"}
              </button>
              <button type="button" onClick={clearFilters} className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">
                <X size={15} aria-hidden="true" /> Clear filters
              </button>
            </div>
          </div>
          {data && !loading ? (
            <p className="text-sm text-slate-600">
              Showing <span className="font-semibold text-forest">{visible.length}</span> of{" "}
              <span className="font-semibold text-forest">{data.options.length}</span> buses
              {data.directCount || data.connectingCount ? ` (${data.directCount} direct, ${data.connectingCount} with a transfer)` : ""}.
              High-crowd buses are never hidden unless you choose a crowd filter.
            </p>
          ) : null}
          {compareNote ? <Notice tone="warn">{compareNote}</Notice> : null}
        </section>

        <section className="mt-6 space-y-4" aria-live="polite">
          {loading ? (
            <>
              <Skeleton className="h-40" />
              <Skeleton className="h-40" />
              <Skeleton className="h-40" />
            </>
          ) : error ? (
            <Notice tone="error">
              {error}
              <span className="mt-2 block">
                <Link href={planHref} className="font-semibold underline">
                  Change your pickup or destination
                </Link>
              </span>
            </Notice>
          ) : data && data.options.length === 0 ? (
            <EmptyState title="No bus journey found for these locations.">
              <p>Try a later departure, the full-day view, or a nearby stop. Only journeys in the official timetable are shown.</p>
              <div className="mt-4 flex justify-center gap-3">
                <button type="button" className={btnSecondary} onClick={() => setWindowMin(1440)}>
                  Show full day
                </button>
                <Link href={planHref} className={btnSecondary}>
                  Change search
                </Link>
              </div>
            </EmptyState>
          ) : data && visible.length === 0 ? (
            <EmptyState title="No buses match the selected filters.">
              <p>{data.options.length} buses are available for this search.</p>
              <button type="button" className={`${btnPrimary} mt-4`} onClick={clearFilters}>
                Clear filters
              </button>
            </EmptyState>
          ) : (
            visible.map((o, i) => (
              <JourneyCard
                key={o.id}
                option={o}
                index={i}
                compareSelected={basket.some((b) => b.id === o.id)}
                compareFull={basket.length >= 3}
                onToggleCompare={toggleCompare}
                mapHref={mapHrefFor(o)}
                tags={tagsFor(o)}
              />
            ))
          )}
        </section>
      </div>

      {basket.length > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-[1050] border-t border-black/5 bg-white/95 backdrop-blur">
          <div className={`${container} flex flex-wrap items-center justify-between gap-3 py-3`}>
            <p className="text-sm font-medium text-forest">
              <GitCompare size={16} className="mr-1.5 inline" aria-hidden="true" />
              {basket.length} of 3 buses selected for comparison
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setBasket([]);
                  setCompareBasket([]);
                }}
                className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"
              >
                Clear
              </button>
              <Link
                href={`/compare?options=${encodeURIComponent(basket.map((b) => b.id).join(";"))}&date=${date}`}
                className={btnPrimary}
              >
                Compare buses
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function ResultsPage() {
  return (
    <Suspense
      fallback={
        <div className={`${container} py-10`}>
          <Skeleton className="h-32" />
        </div>
      }
    >
      <ResultsView />
    </Suspense>
  );
}
