import { and, gte, like, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { busStops } from "@/db/schema";
import { pgArr } from "./http";
import { isMetroName } from "./bus-only";
import { haversineM, normalizeName } from "./util";

export type StopHit = {
  id: string;
  name: string;
  code: string | null;
  lat: number;
  lon: number;
  routes: number;
  distanceM?: number;
};

/** Number of distinct bus routes serving each stop. */
export async function stopRouteCounts(ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (ids.length === 0) return out;
  const r = await db.execute<{ stop_id: string; routes: number }>(
    sql`SELECT st.stop_id, COUNT(DISTINCT t.route_id)::int AS routes
        FROM bus_stop_times st JOIN bus_trips t ON t.trip_id = st.trip_id
        WHERE st.stop_id = ANY(${pgArr(ids)}::text[])
        GROUP BY st.stop_id`,
  );
  for (const row of r.rows) out.set(row.stop_id, row.routes);
  return out;
}

/** Autocomplete search over all bus stops loaded from the official GTFS feed. */
export async function searchStops(q: string, limit = 15): Promise<StopHit[]> {
  // GTFS names abbreviate "Sector" as "Sec"; "sec" is a substring of "sector", so matching works both ways.
  const norm = normalizeName(q).replace(/\bsector\b/g, "sec");
  if (!norm) return [];
  const tokens = norm.split(" ").filter(Boolean).slice(0, 6);
  const rows = await db
    .select()
    .from(busStops)
    .where(
      and(
        sql`${busStops.normName} !~ '(^| )metro( |$)'`,
        ...tokens.map((t) => like(busStops.normName, `%${t}%`)),
      ),
    )
    .orderBy(sql`CASE WHEN ${busStops.normName} LIKE ${`${norm}%`} THEN 0 ELSE 1 END`, sql`length(${busStops.name})`)
    .limit(limit * 3);
  const counts = await stopRouteCounts(rows.map((r) => r.stopId));
  return rows
    .map((r) => ({
      id: r.stopId,
      name: r.name,
      code: r.stopCode,
      lat: r.lat,
      lon: r.lon,
      routes: counts.get(r.stopId) ?? 0,
    }))
    .filter((r) => r.routes > 0)
    .slice(0, limit);
}

/** Bus stops within a radius (metres) of a coordinate, nearest first. */
export async function nearbyStops(lat: number, lon: number, radiusM: number, limit: number): Promise<StopHit[]> {
  const dLat = radiusM / 111000;
  const dLon = radiusM / (111000 * Math.cos((lat * Math.PI) / 180));
  const rows = await db
    .select()
    .from(busStops)
    .where(
      and(
        gte(busStops.lat, lat - dLat),
        lte(busStops.lat, lat + dLat),
        gte(busStops.lon, lon - dLon),
        lte(busStops.lon, lon + dLon),
      ),
    );
  const hits = rows
    .filter((r) => !isMetroName(r.name))
    .map((r) => ({ r, d: haversineM(lat, lon, r.lat, r.lon) }))
    .filter((x) => x.d <= radiusM)
    .sort((a, b) => a.d - b.d)
    .slice(0, limit * 2);
  const counts = await stopRouteCounts(hits.map((h) => h.r.stopId));
  return hits
    .map((h) => ({
      id: h.r.stopId,
      name: h.r.name,
      code: h.r.stopCode,
      lat: h.r.lat,
      lon: h.r.lon,
      routes: counts.get(h.r.stopId) ?? 0,
      distanceM: Math.round(h.d),
    }))
    .filter((s) => s.routes > 0)
    .slice(0, limit);
}
