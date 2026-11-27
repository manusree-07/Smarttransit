import { intParam, latLonParam, ok } from "@/lib/http";
import { nearbyStops, searchStops } from "@/lib/stops";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const limit = intParam(url.searchParams.get("limit"), 12, 1, 40);
  const near = latLonParam(url.searchParams.get("near"));
  if (near) {
    const radius = intParam(url.searchParams.get("radius"), 400, 50, 3000);
    const results = await nearbyStops(near.lat, near.lon, radius, limit);
    return ok({
      mode: "nearby",
      radiusM: radius,
      results,
      message: results.length === 0 ? `No bus stop with service within ${radius} m of this point.` : null,
    });
  }
  if (q.length < 2) return ok({ mode: "search", query: q, results: [], message: "Type at least two characters." });
  const results = await searchStops(q, limit);
  return ok({
    mode: "search",
    query: q,
    results,
    message:
      results.length === 0
        ? "Location not found in the Delhi bus stop database. Try a nearby landmark, another spelling, or pick the place on the map."
        : null,
  });
}
