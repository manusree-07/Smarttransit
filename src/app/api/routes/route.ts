import { sql } from "drizzle-orm";
import { db } from "@/db";
import { busRoutes } from "@/db/schema";
import { fail, intParam, ok } from "@/lib/http";
import { secondsToLabel } from "@/lib/util";
import { isMetroName } from "@/lib/bus-only";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const routeId = url.searchParams.get("routeId");

  if (routeId) {
    const [route] = await db.select().from(busRoutes).where(sql`${busRoutes.routeId} = ${routeId}`).limit(1);
    if (!route) return fail("Route not found in the GTFS bus timetable.", 404);
    const trip = await db.execute<{
      trip_id: string;
      shape_id: string | null;
      headsign: string | null;
      stop_count: number | null;
    }>(
      sql`SELECT trip_id, shape_id, headsign, stop_count FROM bus_trips
          WHERE route_id = ${routeId}
          ORDER BY stop_count DESC NULLS LAST, trip_id LIMIT 1`,
    );
    const rep = trip.rows[0] ?? null;
    const stops = rep
      ? (
          await db.execute<{
            stop_sequence: number;
            stop_id: string;
            name: string;
            lat: number;
            lon: number;
            arr_sec: number;
            dep_sec: number;
          }>(
            sql`SELECT st.stop_sequence, st.stop_id, s.name, s.lat, s.lon, st.arr_sec, st.dep_sec
                FROM bus_stop_times st JOIN bus_stops s ON s.stop_id = st.stop_id
                WHERE st.trip_id = ${rep.trip_id} ORDER BY st.stop_sequence`,
          )
        ).rows
      : [];
    const agg = await db.execute<{ trips: number; first_dep: number | null; last_dep: number | null }>(
      sql`SELECT COUNT(*)::int AS trips, MIN(first_dep)::int AS first_dep, MAX(first_dep)::int AS last_dep
          FROM bus_trips WHERE route_id = ${routeId}`,
    );
    const a = agg.rows[0];
    return ok({
      route,
      representativeTrip: rep ? { tripId: rep.trip_id, shapeId: rep.shape_id, headsign: rep.headsign, stopCount: rep.stop_count } : null,
      stops: stops.filter((s) => !isMetroName(s.name)).map((s) => ({
        seq: s.stop_sequence,
        id: s.stop_id,
        name: s.name,
        lat: s.lat,
        lon: s.lon,
        arrival: secondsToLabel(s.arr_sec),
        departure: secondsToLabel(s.dep_sec),
      })),
      tripCount: a?.trips ?? 0,
      firstDeparture: a?.first_dep != null ? secondsToLabel(a.first_dep) : null,
      lastDeparture: a?.last_dep != null ? secondsToLabel(a.last_dep) : null,
    });
  }

  const q = (url.searchParams.get("q") ?? "").trim();
  const limit = intParam(url.searchParams.get("limit"), 30, 1, 100);
  const pattern = `%${q.replace(/[%_]/g, "")}%`;
  const rows = await db.execute<{
    route_id: string;
    short_name: string;
    long_name: string | null;
    description: string | null;
    trips: number;
  }>(
    sql`SELECT r.route_id, r.short_name, r.long_name, r.description,
               (SELECT COUNT(*)::int FROM bus_trips t WHERE t.route_id = r.route_id) AS trips
        FROM bus_routes r
        WHERE ${q === ""} OR r.short_name ILIKE ${pattern} OR r.description ILIKE ${pattern}
        ORDER BY r.short_name
        LIMIT ${limit}`,
  );
  return ok({
    query: q,
    count: rows.rows.length,
    routes: rows.rows.map((r) => ({
      routeId: r.route_id,
      shortName: r.short_name,
      longName: r.long_name,
      description: r.description,
      trips: r.trips,
    })),
  });
}
