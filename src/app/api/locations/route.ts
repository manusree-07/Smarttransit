import { fail, intParam, ok } from "@/lib/http";
import { searchStops, type StopHit } from "@/lib/stops";

export const dynamic = "force-dynamic";

/** Example places used for quick picks. They are resolved against the GTFS stop list, not hard-coded to coordinates. */
const FEATURED = [
  "Kashmere Gate",
  "Connaught Place",
  "Anand Vihar",
  "Dwarka Sector 21",
  "Nehru Place",
  "Rohini",
  "AIIMS",
  "Lajpat Nagar",
  "Saket",
  "Hauz Khas",
  "Azadpur",
  "Shahdara",
  "Janakpuri",
  "Rajouri Garden",
  "ITO",
  "Mandi House",
  "Vasant Kunj",
  "Pitampura",
  "Uttam Nagar",
  "Mayur Vihar",
];

export async function GET(request: Request) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const limit = intParam(url.searchParams.get("limit"), 12, 1, 30);
  if (q) {
    if (q.length < 2) return fail("Type at least two characters to search.", 400);
    const results = await searchStops(q, limit);
    return ok({
      query: q,
      count: results.length,
      results,
      message:
        results.length === 0
          ? "Location not found in the Delhi bus stop database. Try a nearby landmark, another spelling, or pick the place on the map."
          : null,
      source: "Official Delhi GTFS bus stops",
    });
  }
  const featured: { label: string; stop: StopHit }[] = [];
  for (const name of FEATURED) {
    const hits = await searchStops(name, 1);
    if (hits[0]) featured.push({ label: name, stop: hits[0] });
  }
  return ok({
    featured,
    source: "Official Delhi GTFS bus stops",
    note: "Featured places are resolved against the loaded GTFS stop list. Any stop can be searched through /api/stops/search.",
  });
}
