"use client";

import { useEffect, useState } from "react";
import { Bus, LocateFixed, Search, X } from "lucide-react";
import type { StopHit } from "@/lib/stops";
import { apiGet } from "@/lib/client/api";
import { getRecentPlaces, type Place } from "@/lib/client/recent";
import { inputCls, labelCls } from "@/components/ui";

type Props = {
  id: string;
  label: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  onUseCurrent?: () => void;
  currentBusy?: boolean;
  placeholder?: string;
  hint?: string;
  error?: string;
};

/** Searchable bus stop / place field backed by the GTFS stop list, with GPS and recent places. */
export function LocationField({ id, label, value, onChange, onUseCurrent, currentBusy, placeholder, hint, error }: Props) {
  const [text, setText] = useState(value?.label ?? "");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<StopHit[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [recents, setRecents] = useState<Place[]>([]);

  // Follow external changes (GPS label, map selection, swap)
  useEffect(() => {
    setText(value?.label ?? "");
  }, [value?.label]);

  useEffect(() => {
    const q = text.trim();
    if (!open) return;
    if (value && q === value.label) {
      setResults([]);
      setMessage(null);
      return;
    }
    if (q.length < 2) {
      setResults([]);
      setMessage(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const d = await apiGet<{ results: StopHit[]; message: string | null }>(
          "/api/stops/search",
          { q, limit: 8 },
          ctrl.signal,
        );
        setResults(d.results);
        setMessage(d.message);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setMessage("Search is unavailable right now. Please try again.");
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [text, open, value]);

  const choose = (p: Place) => {
    setText(p.label);
    onChange(p);
    setOpen(false);
  };

  const showList = open && (results.length > 0 || loading || message !== null || (text.trim() === "" && recents.length > 0));

  return (
    <div className="relative">
      <label htmlFor={id} className={labelCls}>
        {label}
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={18} aria-hidden="true" />
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={showList}
          aria-autocomplete="list"
          aria-controls={`${id}-list`}
          autoComplete="off"
          value={text}
          placeholder={placeholder ?? "Search a bus stop or place"}
          onFocus={() => {
            setOpen(true);
            setRecents(getRecentPlaces());
          }}
          onBlur={() => setTimeout(() => setOpen(false), 160)}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            if (value) onChange(null);
          }}
          className={`${inputCls} pl-10 pr-24 ${error ? "border-red-400 focus:border-red-500" : ""}`}
        />
        <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
          {onUseCurrent ? (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onUseCurrent}
              disabled={currentBusy}
              aria-label="Use my current location"
              title="Use my current location"
              className="grid h-9 w-9 place-items-center rounded-lg text-brand-600 transition hover:bg-brand-50 disabled:opacity-40"
            >
              <LocateFixed size={18} />
            </button>
          ) : null}
          {text ? (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setText("");
                setResults([]);
                onChange(null);
              }}
              aria-label="Clear location"
              className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100"
            >
              <X size={16} />
            </button>
          ) : null}
        </div>
      </div>
      {error ? <p className="mt-1.5 text-xs font-medium text-red-600">{error}</p> : hint ? <p className="mt-1.5 text-xs text-slate-500">{hint}</p> : null}

      {showList ? (
        <ul
          id={`${id}-list`}
          role="listbox"
          className="absolute z-[1200] mt-2 max-h-80 w-full overflow-auto rounded-2xl bg-white py-2 shadow-xl ring-1 ring-black/10"
        >
          {text.trim() === "" && recents.length > 0 ? (
            <>
              <li className="px-4 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Recent places</li>
              {recents.map((p) => (
                <li key={`${p.kind}-${p.label}`}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(p)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50"
                  >
                    <span className="grid h-8 w-8 place-items-center rounded-lg bg-slate-100 text-slate-600">
                      <Bus size={15} />
                    </span>
                    <span className="truncate text-sm text-slate-700">{p.label}</span>
                  </button>
                </li>
              ))}
            </>
          ) : null}
          {results.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose({ kind: "stop", stopId: r.id, label: r.name, lat: r.lat, lon: r.lon })}
                className="flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-brand-50"
              >
                <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600">
                  <Bus size={15} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-forest">{r.name}</span>
                  <span className="block text-xs text-slate-500">
                    {r.code ? `Stop ${r.code} · ` : ""}
                    {r.routes} bus routes
                  </span>
                </span>
              </button>
            </li>
          ))}
          {loading ? <li className="px-4 py-3 text-sm text-slate-500">Searching bus stops…</li> : null}
          {!loading && message && results.length === 0 && text.trim().length >= 2 ? (
            <li className="px-4 py-3 text-sm leading-relaxed text-amber-800">{message}</li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
