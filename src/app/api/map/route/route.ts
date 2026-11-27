import { sql } from "drizzle-orm";
import { db } from "@/db";
import { busRoutes } from "@/db/schema";
import { fail, latLonParam, ok } from "@/lib/http";
import { secondsToLabel } from "@/lib/util";
import { isMetroName } from "@/lib/bus-only";

export const dynamic = "force-dynamic";

type Pt = [number, number];

/**
 * Route geometry for the map.
 * - ?routeId= or ?tripId= returns the GTFS shapes.txt polyline (actual route geometry) and stops.
 * - ?mode=walk&from=lat,lon&to=lat,lon returns a walking route from OSRM (OpenStreetMap foot profile).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  if (url.searchParams.get("mode") === "walk") return walkingRoute(url);

  const routeId = url.searchParams.get("routeId");
  let tripId = url.searchParams.get("tripId");
  if (!routeId && !tripId) return fail("Provide routeId, tripId or mode=walk.", 400);

  if (!tripId && routeId) {
    const rep = await db.execute<{ trip_id: string }>(
      sql`SELECT trip_id FROM bus_trips WHERE route_id = ${routeId} ORDER BY stop_count DESC NULLS LAST, trip_id LIMIT 1`,
    );
    tripId = rep.rows[0]?.trip_id ?? null;
    if (!tripId) return fail("No trip found for this route.", 404);
  }

  const trip = await db.execute<{ trip_id: string; route_id: string; shape_id: string | null; short_name: string; long_name: string | null; headsign: string | null }>(
    sql`SELECT t.trip_id, t.route_id, t.shape_id, r.short_name, r.long_name, t.headsign
        FROM bus_trips t JOIN bus_routes r ON r.route_id = t.route_id WHERE t.trip_id = ${tripId}`,
  );
  const info = trip.rows[0];
  if (!info) return fail("Trip not found in the GTFS timetable.", 404);

  const stops = await db.execute<{ seq: number; stop_id: string; name: string; lat: number; lon: number; arr_sec: number; dep_sec: number }>(
    sql`SELECT st.stop_sequence AS seq, st.stop_id, s.name, s.lat, s.lon, st.arr_sec, st.dep_sec
        FROM bus_stop_times st JOIN bus_stops s ON s.stop_id = st.stop_id
        WHERE st.trip_id = ${tripId} ORDER BY st.stop_sequence`,
  );
  const shapeRes = info.shape_id
    ? await db.execute<{ points: Pt[] }>(sql`SELECT points FROM bus_shapes WHERE shape_id = ${info.shape_id}`)
    : null;
  const shape = (shapeRes?.rows[0]?.points ?? []) as Pt[];

  return ok({
    routeId: info.route_id,
    tripId: info.trip_id,
    routeName: info.short_name,
    routeLongName: info.long_name,
    headsign: info.headsign,
    shapeId: info.shape_id,
    shapeAvailable: shape.length > 1,
    shape,
    stops: stops.rows.filter((s) => !isMetroName(s.name)).map((s) => ({
      seq: s.seq,
      id: s.stop_id,
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      arrival: secondsToLabel(s.arr_sec),
      departure: secondsToLabel(s.dep_sec),
    })),
    source:
      shape.length > 1
        ? "GTFS shapes.txt (actual route geometry)"
        : "No shape is published for this trip in GTFS, so no road geometry is drawn.",
  });
}

async function walkingRoute(url: URL): Promise<Response> {
  const from = latLonParam(url.searchParams.get("from"));
  const to = latLonParam(url.searchParams.get("to"));
  if (!from || !to) return fail("from and to must be lat,lon coordinates.", 400);
  const endpoint = `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson`;
  try {
    const res = await fetch(endpoint, { signal: AbortSignal.timeout(9000), cache: "no-store" });
    if (!res.ok) throw new Error(`OSRM responded with ${res.status}`);
    const json = (await res.json()) as {
      code?: string;
      routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[];
    };
    const route = json.routes?.[0];
    if (json.code !== "Ok" || !route) throw new Error("No walking route found");
    return ok({
      available: true,
      mode: "walk",
      geometry: route.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
      distanceM: Math.round(route.distance),
      durationMin: Math.round(route.duration / 60),
      source: "OSRM foot profile (OpenStreetMap data)",
    });
  } catch (err) {
    return ok({
      available: false,
      mode: "walk",
      geometry: [],
      message: `Walking route unavailable right now (${err instanceof Error ? err.message : "routing error"}). No line is drawn; the walking distance is estimated as a straight-line distance only.`,
    });
  }
}
