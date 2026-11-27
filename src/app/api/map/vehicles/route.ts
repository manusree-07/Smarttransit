import { sql } from "drizzle-orm";
import { db } from "@/db";
import { fail, ok, pgArr } from "@/lib/http";
import { activeServiceIds } from "@/lib/journey";
import { istNow, isValidDate, isValidTime, timeToSeconds, secondsToHHMM } from "@/lib/util";

export const dynamic = "force-dynamic";

type Pt = [number, number];

function nearestIndex(points: Pt[], lat: number, lon: number): number {
  let best = 0;
  let bd = Number.POSITIVE_INFINITY;
  for (let i = 0; i < points.length; i++) {
    const d = (points[i][0] - lat) ** 2 + (points[i][1] - lon) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

/**
 * SIMULATED bus positions. For each trip active at the chosen time, the position is interpolated
 * along the GTFS shape between the two stops that bracket the current time in the timetable.
 * These are not live GPS readings; the response is labelled accordingly.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const now = istNow();
  const routeId = url.searchParams.get("routeId");
  const date = url.searchParams.get("date") ?? now.date;
  const time = url.searchParams.get("time") ?? now.time;
  if (!routeId) return fail("routeId is required.", 400);
  if (!isValidDate(date)) return fail("Date must be YYYY-MM-DD.", 400);
  if (!isValidTime(time)) return fail("Time must be HH:MM.", 400);
  const t = timeToSeconds(time);
  const services = await activeServiceIds(date);
  const trips = services.length
    ? await db.execute<{ trip_id: string; shape_id: string | null; short_name: string; headsign: string | null }>(
        sql`SELECT t.trip_id, t.shape_id, t.headsign, r.short_name
            FROM bus_trips t JOIN bus_routes r ON r.route_id = t.route_id
            WHERE t.route_id = ${routeId} AND t.service_id = ANY(${pgArr(services)}::text[])
              AND t.first_dep <= ${t} AND t.last_arr >= ${t}
            LIMIT 60`,
      )
    : { rows: [] };

  const tripIds = trips.rows.map((r) => r.trip_id);
  const shapeIds = [...new Set(trips.rows.map((r) => r.shape_id).filter((s): s is string => Boolean(s)))];
  const stopRows = tripIds.length
    ? await db.execute<{ trip_id: string; stop_sequence: number; name: string; lat: number; lon: number; arr_sec: number; dep_sec: number }>(
        sql`SELECT st.trip_id, st.stop_sequence, s.name, s.lat, s.lon, st.arr_sec, st.dep_sec
            FROM bus_stop_times st JOIN bus_stops s ON s.stop_id = st.stop_id
            WHERE st.trip_id = ANY(${pgArr(tripIds)}::text[])
            ORDER BY st.trip_id, st.stop_sequence`,
      )
    : { rows: [] };
  const shapeRows = shapeIds.length
    ? await db.execute<{ shape_id: string; points: Pt[] }>(
        sql`SELECT shape_id, points FROM bus_shapes WHERE shape_id = ANY(${pgArr(shapeIds)}::text[])`,
      )
    : { rows: [] };
  const shapes = new Map(shapeRows.rows.map((s) => [s.shape_id, s.points] as const));
  const stopsByTrip = new Map<string, typeof stopRows.rows>();
  for (const s of stopRows.rows) {
    const arr = stopsByTrip.get(s.trip_id) ?? [];
    arr.push(s);
    stopsByTrip.set(s.trip_id, arr);
  }

  const vehicles: {
    tripId: string;
    routeName: string;
    headsign: string | null;
    lat: number;
    lon: number;
    progressPct: number;
    nextStop: string;
    departureAtNext: string;
    source: "simulated";
  }[] = [];

  for (const trip of trips.rows) {
    const stops = stopsByTrip.get(trip.trip_id) ?? [];
    const shape = trip.shape_id ? shapes.get(trip.shape_id) : undefined;
    if (!shape || shape.length < 2 || stops.length < 2) continue;
    for (let k = 0; k < stops.length - 1; k++) {
      const a = stops[k];
      const b = stops[k + 1];
      if (t < a.dep_sec || t > b.arr_sec) continue;
      const span = Math.max(1, b.arr_sec - a.dep_sec);
      const f = Math.min(1, Math.max(0, (t - a.dep_sec) / span));
      const ia = nearestIndex(shape, a.lat, a.lon);
      const ib = nearestIndex(shape, b.lat, b.lon);
      const pos = ia + f * (ib - ia);
      const i0 = Math.min(shape.length - 1, Math.max(0, Math.floor(pos)));
      const i1 = Math.min(shape.length - 1, i0 + 1);
      const frac = pos - i0;
      const lat = shape[i0][0] + (shape[i1][0] - shape[i0][0]) * frac;
      const lon = shape[i0][1] + (shape[i1][1] - shape[i0][1]) * frac;
      const first = stops[0].dep_sec;
      const last = stops[stops.length - 1].arr_sec;
      vehicles.push({
        tripId: trip.trip_id,
        routeName: trip.short_name,
        headsign: trip.headsign,
        lat: Number(lat.toFixed(6)),
        lon: Number(lon.toFixed(6)),
        progressPct: Math.round(((t - first) / Math.max(1, last - first)) * 100),
        nextStop: b.name,
        departureAtNext: secondsToHHMM(b.dep_sec),
        source: "simulated",
      });
      break;
    }
  }

  return ok({
    routeId,
    date,
    time,
    mode: "simulated",
    disclaimer:
      "Simulated bus positions calculated from the GTFS timetable and shape geometry. These are NOT live GPS readings. Live GTFS-Realtime VehiclePositions requires authorised access.",
    realtime: {
      configured: false,
      feed: "Delhi Buses: GTFS-RT feed (Transport Stack, subscription access)",
      status: "Not configured. Live positions are shown only when an authorised feed is connected.",
    },
    lastUpdated: new Date().toISOString(),
    count: vehicles.length,
    vehicles,
  });
}
