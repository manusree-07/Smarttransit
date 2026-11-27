"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, ChevronDown, ChevronUp, Footprints, GitCompare, MapPin, Route as RouteIcon, Timer } from "lucide-react";
import type { JourneyOption } from "@/lib/journey";
import { CrowdBadge } from "@/components/CrowdBadge";
import { btnSecondary, card } from "@/components/ui";
import { formatDistance, formatDuration, secondsToHHMM } from "@/lib/util";

type Props = {
  option: JourneyOption;
  index: number;
  compareSelected: boolean;
  compareFull: boolean;
  onToggleCompare: (option: JourneyOption) => void;
  mapHref: string;
  tags?: string[];
};

export function JourneyCard({ option, index, compareSelected, compareFull, onToggleCompare, mapHref, tags = [] }: Props) {
  const [open, setOpen] = useState(false);
  const first = option.legs[0];
  const last = option.legs[option.legs.length - 1];
  const crowdAvailable = option.crowd.status === "available";

  return (
    <article className={`${card} animate-fade-up`} aria-label={`Bus option ${index + 1}`}>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {option.legs.map((leg, i) => (
              <span key={`${leg.tripId}-${i}`} className="inline-flex items-center gap-1.5 rounded-lg bg-forest px-2.5 py-1 text-sm font-bold text-white">
                <RouteIcon size={14} aria-hidden="true" />
                {leg.routeName}
              </span>
            ))}
            <span className="text-xs font-medium text-slate-500">
              {option.type === "direct" ? "Direct" : `${option.transfers} transfer`}
            </span>
            {tags.map((t) => (
              <span key={t} className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                {t}
              </span>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px]">
            <span className="font-bold text-forest">{secondsToHHMM(option.depSec)}</span>
            <span className="min-w-0 truncate text-slate-700">{first.board.name}</span>
            <ArrowRight size={16} className="shrink-0 text-slate-400" aria-hidden="true" />
            <span className="font-bold text-forest">{secondsToHHMM(option.arrSec)}</span>
            <span className="min-w-0 truncate text-slate-700">{last.alight.name}</span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <Timer size={15} aria-hidden="true" />
              {formatDuration(option.durationMin)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <RouteIcon size={15} aria-hidden="true" />
              {option.distanceM > 0 ? formatDistance(option.distanceM) : "Distance n/a"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Footprints size={15} aria-hidden="true" />
              {Math.round(option.walkFromM + option.walkToM)} m walking
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MapPin size={15} aria-hidden="true" />
              {first.stopsBetween + 2} stops on first bus
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-3 lg:w-72 lg:items-end">
          <div className="flex flex-col items-start gap-1.5 lg:items-end">
            <CrowdBadge k={option.crowd.key} />
            <p className="text-xs text-slate-500 lg:text-right">
              {crowdAvailable
                ? `Estimated demand: about ${option.crowd.perBus?.toFixed(1)} passengers per bus at ${String(option.crowd.hour).padStart(2, "0")}:00`
                : option.crowd.reason ?? "Crowd data unavailable"}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 lg:justify-end">
            <Link href={mapHref} className={btnSecondary}>
              <MapPin size={16} aria-hidden="true" />
              View on Map
            </Link>
            <button
              type="button"
              onClick={() => onToggleCompare(option)}
              disabled={compareFull && !compareSelected}
              aria-pressed={compareSelected}
              className={`${btnSecondary} ${compareSelected ? "bg-brand-50 text-brand-600 ring-brand/40" : ""}`}
            >
              <GitCompare size={16} aria-hidden="true" />
              {compareSelected ? "Added to compare" : "Compare"}
            </button>
            <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className={btnSecondary}>
              {open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
              {open ? "Hide details" : "View details"}
            </button>
          </div>
        </div>
      </div>

      {open ? (
        <div className="animate-fade-up mt-5 space-y-4 border-t border-slate-100 pt-5">
          {option.legs.map((leg, i) => (
            <div key={`${leg.tripId}-d-${i}`} className="rounded-xl bg-slate-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-forest">
                  Bus {leg.routeName}
                  {leg.headsign ? ` towards ${leg.headsign}` : ""}
                </p>
                <CrowdBadge k={leg.crowd.key} short />
              </div>
              <ol className="mt-3 space-y-2 text-sm">
                <li className="flex justify-between gap-3">
                  <span className="font-medium text-slate-800">Board at {leg.board.name}</span>
                  <span className="shrink-0 text-slate-600">{secondsToHHMM(leg.depSec)}</span>
                </li>
                {leg.intermediate.length > 0 ? (
                  <li className="rounded-lg bg-white p-3 text-xs leading-relaxed text-slate-600 ring-1 ring-black/5">
                    <p className="mb-1 font-semibold text-slate-700">{leg.intermediate.length} intermediate stops</p>
                    <div className="max-h-32 overflow-auto">{leg.intermediate.map((s) => s.name).join(" · ")}</div>
                  </li>
                ) : (
                  <li className="text-xs text-slate-500">No intermediate stops.</li>
                )}
                <li className="flex justify-between gap-3">
                  <span className="font-medium text-slate-800">Alight at {leg.alight.name}</span>
                  <span className="shrink-0 text-slate-600">{secondsToHHMM(leg.arrSec)}</span>
                </li>
              </ol>
              <p className="mt-3 text-xs text-slate-500">
                In vehicle {formatDuration(leg.inVehicleMin)} · {formatDistance(leg.distanceM)} measured along{" "}
                {leg.distanceSource === "shape" ? "the GTFS route shape" : "the stop sequence (no shape published)"}
              </p>
              {leg.crowd.status === "unavailable" && leg.crowd.reason ? (
                <p className="mt-1 text-xs text-slate-500">Crowd: {leg.crowd.reason}</p>
              ) : null}
            </div>
          ))}
          {option.transfer ? (
            <div className="rounded-xl bg-amber-50 p-4 text-sm leading-relaxed text-amber-900 ring-1 ring-amber-200">
              Transfer at <span className="font-semibold">{option.transfer.stop.name}</span>: arrive {secondsToHHMM(option.transfer.arrSec)}, board the next bus at{" "}
              {secondsToHHMM(option.transfer.depSec)} (wait {formatDuration(option.transfer.waitMin)}).
            </div>
          ) : null}
          <p className="text-xs text-slate-500">
            {crowdAvailable
              ? "The crowd category is based on predicted passengers per scheduled bus for this departure hour. It is estimated demand from ticket records, not measured onboard occupancy."
              : "No crowd estimate is available for this journey. Timetable details are still accurate."}
          </p>
        </div>
      ) : null}
    </article>
  );
}
