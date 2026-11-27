import { sql, inArray } from "drizzle-orm";
import { db } from "@/db";
import { busRoutes, busStops } from "@/db/schema";
import { fail, intParam, ok, pgArr } from "@/lib/http";
import { crowdInfo, activeServiceIds } from "@/lib/journey";
import { getActiveModel } from "@/lib/crowd-model";
import { istNow, isValidDate, isValidTime, mondayIndex, secondsToLabel, timeToSeconds } from "@/lib/util";

export const dynamic = "force-dynamic";

/** Upcoming departures of one route at one stop, each with its own crowd estimate. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const now = istNow();
  const routeId = url.searchParams.get("routeId");
  const stopId = url.searchParams.get("stopId");
  const date = url.searchParams.get("date") ?? now.date;
  const time = url.searchParams.get("time") ?? now.time;
  const limit = intParam(url.searchParams.get("limit"), 25, 1, 80);
  if (!routeId || !stopId) return fail("routeId and stopId are required.", 400);
  if (!isValidDate(date)) return fail("Date must be YYYY-MM-DD.", 400);
  if (!isValidTime(time)) return fail("Time must be HH:MM.", 400);

  const [route] = await db.select().from(busRoutes).where(inArray(busRoutes.routeId, [routeId])).limit(1);
  const [stop] = await db.select().from(busStops).where(inArray(busStops.stopId, [stopId])).limit(1);
  if (!route) return fail("Route not found in the GTFS bus timetable.", 404);
  if (!stop) return fail("Stop not found in the GTFS bus stop list.", 404);

  const services = await activeServiceIds(date);
  const from = timeToSeconds(time);
  const dow = mondayIndex(date);
  const model = await getActiveModel();
  if (services.length === 0) {
    return ok({ route, stop, date, time, buses: [], message: "No bus service is scheduled on the selected date." });
  }
  const rows = await db.execute<{
    trip_id: string;
    dep_sec: number;
    arr_sec: number;
    headsign: string | null;
    stop_count: number | null;
  }>(
    sql`SELECT st.trip_id, st.dep_sec, st.arr_sec, t.headsign, t.stop_count
        FROM bus_stop_times st JOIN bus_trips t ON t.trip_id = st.trip_id
        WHERE st.stop_id = ${stopId} AND t.route_id = ${routeId}
          AND st.dep_sec >= ${from} AND st.dep_sec <= ${from + 3 * 3600}
          AND t.service_id = ANY(${pgArr(services)}::text[])
        ORDER BY st.dep_sec LIMIT ${limit}`,
  );
  const buses = rows.rows.map((r) => ({
    tripId: r.trip_id,
    departure: secondsToLabel(r.dep_sec),
    departureSec: r.dep_sec,
    arrivalAtStop: secondsToLabel(r.arr_sec),
    headsign: r.headsign,
    stopCount: r.stop_count,
    crowd: crowdInfo(model, routeId, r.dep_sec, dow),
  }));
  return ok({
    route,
    stop,
    date,
    time,
    buses,
    modelAvailable: model !== null,
    message: buses.length === 0 ? "No further departures from this stop in the next three hours." : null,
  });
}
