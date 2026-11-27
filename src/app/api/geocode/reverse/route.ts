import { fail, latLonParam, ok } from "@/lib/http";
import { nearbyStops } from "@/lib/stops";

export const dynamic = "force-dynamic";

type CacheEntry = { value: unknown; at: number };
const cache = new Map<string, CacheEntry>();
const TTL_MS = 10 * 60 * 1000;

/** Reverse geocoding through OpenStreetMap Nominatim, with a nearest-bus-stop fallback. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const p = latLonParam(`${url.searchParams.get("lat")},${url.searchParams.get("lon")}`);
  if (!p) return fail("lat and lon are required.", 400);
  const key = `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return ok(hit.value);

  let value: Record<string, unknown>;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${p.lat}&lon=${p.lon}&zoom=18&addressdetails=1`,
      {
        headers: {
          "User-Agent": "SmartTransit/1.0 (Delhi bus journey planner)",
          "Accept-Language": "en",
        },
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      },
    );
    if (!res.ok) throw new Error(`Nominatim responded with ${res.status}`);
    const json = (await res.json()) as {
      display_name?: string;
      address?: Record<string, string | undefined>;
    };
    const a = json.address ?? {};
    const short = [a.road ?? a.pedestrian ?? a.suburb, a.neighbourhood ?? a.suburb ?? a.quarter, a.city_district ?? a.town ?? a.city]
      .filter((x): x is string => Boolean(x))
      .slice(0, 2)
      .join(", ");
    value = {
      source: "nominatim",
      address: json.display_name ?? short,
      shortAddress: short || json.display_name || null,
      lat: p.lat,
      lon: p.lon,
    };
  } catch {
    const near = await nearbyStops(p.lat, p.lon, 600, 1);
    value = {
      source: "nearest-stop",
      address: near[0] ? `Near ${near[0].name} bus stop` : null,
      shortAddress: near[0] ? `Near ${near[0].name}` : null,
      nearestStop: near[0] ?? null,
      lat: p.lat,
      lon: p.lon,
      note: "Address service unavailable; showing the nearest GTFS bus stop instead.",
    };
  }
  cache.set(key, { value, at: Date.now() });
  return ok(value);
}
