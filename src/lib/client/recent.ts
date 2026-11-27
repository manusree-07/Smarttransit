/** Browser-only storage helpers (recent places, recent searches, compare basket). */

export type Place =
  | { kind: "stop"; stopId: string; label: string; lat?: number; lon?: number }
  | { kind: "geo"; lat: number; lon: number; label: string };

export function placeParam(p: Place): string {
  return p.kind === "stop" ? `stop:${p.stopId}` : `geo:${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
}

export function placeKey(p: Place): string {
  return p.kind === "stop" ? `stop:${p.stopId}` : `geo:${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
}

export type RecentSearch = { from: Place; to: Place; date: string; time: string; at: number };
export type CompareItem = { id: string; label: string };

const KEYS = {
  places: "smarttransit.recentPlaces",
  searches: "smarttransit.recentSearches",
  compare: "smarttransit.compareBasket",
};

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage may be unavailable (private mode); searches still work */
  }
}

export function getRecentPlaces(): Place[] {
  return read<Place[]>(KEYS.places, []);
}

export function pushRecentPlace(p: Place): void {
  const next = [p, ...getRecentPlaces().filter((x) => placeKey(x) !== placeKey(p))].slice(0, 6);
  write(KEYS.places, next);
}

export function getRecentSearches(): RecentSearch[] {
  return read<RecentSearch[]>(KEYS.searches, []);
}

export function pushRecentSearch(s: Omit<RecentSearch, "at">): void {
  const next = [{ ...s, at: Date.now() }, ...getRecentSearches()].slice(0, 6);
  write(KEYS.searches, next);
}

export function clearRecent(): void {
  write(KEYS.places, []);
  write(KEYS.searches, []);
}

export function getCompareBasket(): CompareItem[] {
  return read<CompareItem[]>(KEYS.compare, []);
}

export function setCompareBasket(items: CompareItem[]): void {
  write(KEYS.compare, items.slice(0, 3));
}
