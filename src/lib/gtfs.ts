import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { unzipSync } from "fflate";
import { db } from "@/db";
import {
  busCalendarDates,
  busCalendars,
  busRoutes,
  busShapes,
  busStopTimes,
  busStops,
  busTrips,
} from "@/db/schema";
import { CsvStream, parseCsvText } from "./csv";
import { haversineM, normalizeName, parseGtfsTime } from "./util";

export type Progress = (stage: string, pct: number) => Promise<void>;

export const GTFS_FILE_NAMES = [
  "agency.txt",
  "stops.txt",
  "routes.txt",
  "trips.txt",
  "stop_times.txt",
  "calendar.txt",
  "calendar_dates.txt",
  "shapes.txt",
  "feed_info.txt",
];
export const GTFS_REQUIRED_FILES = ["agency.txt", "stops.txt", "routes.txt", "trips.txt", "stop_times.txt"];

const REQUIRED_COLUMNS: Record<string, string[]> = {
  "agency.txt": ["agency_name"],
  "stops.txt": ["stop_id", "stop_name", "stop_lat", "stop_lon"],
  "routes.txt": ["route_id", "route_type"],
  "trips.txt": ["route_id", "service_id", "trip_id"],
  "stop_times.txt": ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
  "calendar.txt": [
    "service_id",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
    "start_date",
    "end_date",
  ],
  "calendar_dates.txt": ["service_id", "date", "exception_type"],
  "shapes.txt": ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"],
};

const DAY_COLUMNS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

/** GTFS route_type values that denote buses (3, trolleybus 11/800, extended bus 700-716). */
export function isBusRouteType(t: number): boolean {
  return t === 3 || t === 11 || t === 800 || (t >= 700 && t <= 716);
}

type Cols = Record<string, number>;
const baseName = (p: string): string => p.split("/").pop() ?? p;
const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

export function col(fields: string[], c: Cols, name: string): string {
  const i = c[name];
  if (i === undefined) return "";
  const v = fields[i];
  return v === undefined ? "" : v.trim();
}

export function parseTable(
  bytes: Uint8Array,
  onRow: (fields: string[], c: Cols) => void,
): { columns: string[]; rows: number } {
  const text = new TextDecoder("utf-8").decode(bytes);
  let header: Cols | null = null;
  let columns: string[] = [];
  let rows = 0;
  const stream = new CsvStream((fields) => {
    if (header === null) {
      columns = fields.map((h) => h.trim().toLowerCase());
      const map: Cols = {};
      columns.forEach((h, i) => {
        if (map[h] === undefined) map[h] = i;
      });
      header = map;
      return;
    }
    rows++;
    onRow(fields, header);
  });
  stream.push(text, true);
  return { columns, rows };
}

/** Reads GTFS entries from a ZIP archive (or a single .txt file) keyed by base file name. */
export async function readGtfsEntries(path: string, singleName?: string): Promise<Record<string, Uint8Array>> {
  const buf = new Uint8Array(await readFile(path));
  const isZip = buf.length > 1 && buf[0] === 0x50 && buf[1] === 0x4b;
  if (!isZip) return { [singleName ?? baseName(path)]: buf };
  const wanted = new Set<string>(GTFS_FILE_NAMES);
  const raw = unzipSync(buf, {
    filter: (f) => !f.name.startsWith("__MACOSX") && wanted.has(baseName(f.name)),
  });
  const out: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(raw)) {
    const b = baseName(name);
    if (out[b] === undefined) out[b] = data;
  }
  return out;
}

export type FileInfo = { present: boolean; columns: string[]; rows: number; missingColumns: string[] };

export type GtfsReport = {
  kind: "zip" | "file";
  valid: boolean;
  errors: string[];
  warnings: string[];
  files: Record<string, FileInfo>;
  stats: Record<string, number | string | null>;
  integrity: Record<string, number>;
  missingValues: Record<string, Record<string, number>>;
  checkedAt: string;
};

function countMissing(
  store: Record<string, Record<string, number>>,
  file: string,
  cols: string[],
  fields: string[],
  c: Cols,
): void {
  for (const k of cols) {
    if (c[k] !== undefined && col(fields, c, k) === "") {
      store[file] = store[file] ?? {};
      store[file][k] = (store[file][k] ?? 0) + 1;
    }
  }
}

/** Full structural and referential validation of a GTFS ZIP or a single GTFS file. */
export function buildGtfsReport(entries: Record<string, Uint8Array>, kind: "zip" | "file"): GtfsReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const files: Record<string, FileInfo> = {};
  const integrity: Record<string, number> = {};
  const stats: Record<string, number | string | null> = {};
  const missingValues: Record<string, Record<string, number>> = {};
  const names = Object.keys(entries);
  const zip = kind === "zip";

  if (zip) {
    for (const req of GTFS_REQUIRED_FILES) {
      if (!names.includes(req)) errors.push(`Missing required file: ${req}`);
    }
    if (!names.includes("calendar.txt") && !names.includes("calendar_dates.txt")) {
      errors.push("Missing service calendar: calendar.txt or calendar_dates.txt is required.");
    }
    if (!names.includes("shapes.txt")) {
      warnings.push("shapes.txt is not present; road geometry cannot be drawn from the feed.");
    }
  }

  // Header checks for every recognised file
  for (const name of names) {
    const sample = entries[name].subarray(0, Math.min(entries[name].length, 65536));
    const head = parseCsvText(new TextDecoder().decode(sample))[0] ?? [];
    const columns = head.map((h) => h.trim().toLowerCase());
    const missingColumns = (REQUIRED_COLUMNS[name] ?? []).filter((r) => !columns.includes(r));
    if (name === "routes.txt" && !columns.includes("route_short_name") && !columns.includes("route_long_name")) {
      missingColumns.push("route_short_name or route_long_name");
    }
    files[name] = { present: true, columns, rows: 0, missingColumns };
    if (missingColumns.length) errors.push(`${name} is missing required column(s): ${missingColumns.join(", ")}`);
  }

  if (names.includes("agency.txt")) {
    files["agency.txt"].rows = parseTable(entries["agency.txt"], () => {}).rows;
  }

  // Stops
  const stopIds = new Set<string>();
  let dupStops = 0;
  let badCoords = 0;
  if (names.includes("stops.txt")) {
    const info = parseTable(entries["stops.txt"], (f, c) => {
      countMissing(missingValues, "stops.txt", ["stop_id", "stop_name", "stop_lat", "stop_lon"], f, c);
      const id = col(f, c, "stop_id");
      if (!id) return;
      if (stopIds.has(id)) {
        dupStops++;
        return;
      }
      stopIds.add(id);
      const lat = Number(col(f, c, "stop_lat"));
      const lon = Number(col(f, c, "stop_lon"));
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) badCoords++;
    });
    files["stops.txt"].rows = info.rows;
  }

  // Routes (bus-only subset is used for the search engine)
  const routeIds = new Set<string>();
  const busRouteIds = new Set<string>();
  let dupRoutes = 0;
  let nonBusRoutes = 0;
  if (names.includes("routes.txt")) {
    const info = parseTable(entries["routes.txt"], (f, c) => {
      countMissing(missingValues, "routes.txt", ["route_id", "route_type"], f, c);
      const id = col(f, c, "route_id");
      if (!id) return;
      if (routeIds.has(id)) {
        dupRoutes++;
        return;
      }
      routeIds.add(id);
      const type = Number(col(f, c, "route_type"));
      if (isBusRouteType(type)) busRouteIds.add(id);
      else nonBusRoutes++;
    });
    files["routes.txt"].rows = info.rows;
    if (busRouteIds.size === 0) errors.push("No bus routes (route_type 3) were found in routes.txt.");
  }

  // Calendars
  const serviceIds = new Set<string>();
  let minStart = "";
  let maxEnd = "";
  if (names.includes("calendar.txt")) {
    const info = parseTable(entries["calendar.txt"], (f, c) => {
      countMissing(missingValues, "calendar.txt", ["service_id", "start_date", "end_date"], f, c);
      const sid = col(f, c, "service_id");
      if (sid) serviceIds.add(sid);
      const s = col(f, c, "start_date");
      const e = col(f, c, "end_date");
      if (s && (!minStart || s < minStart)) minStart = s;
      if (e && e > maxEnd) maxEnd = e;
    });
    files["calendar.txt"].rows = info.rows;
  }
  if (names.includes("calendar_dates.txt")) {
    const info = parseTable(entries["calendar_dates.txt"], (f, c) => {
      const sid = col(f, c, "service_id");
      if (sid) serviceIds.add(sid);
    });
    files["calendar_dates.txt"].rows = info.rows;
  }

  // Shapes
  const shapeIds = new Set<string>();
  let shapePoints = 0;
  if (names.includes("shapes.txt")) {
    const info = parseTable(entries["shapes.txt"], (f, c) => {
      const sid = col(f, c, "shape_id");
      if (sid) shapeIds.add(sid);
      shapePoints++;
    });
    files["shapes.txt"].rows = info.rows;
  }

  // Trips
  const tripIds = new Set<string>();
  let dupTrips = 0;
  let unknownRouteRefs = 0;
  let unknownServiceRefs = 0;
  let unknownShapeRefs = 0;
  if (names.includes("trips.txt")) {
    const info = parseTable(entries["trips.txt"], (f, c) => {
      countMissing(missingValues, "trips.txt", ["trip_id", "route_id", "service_id"], f, c);
      const id = col(f, c, "trip_id");
      if (!id) return;
      if (tripIds.has(id)) {
        dupTrips++;
        return;
      }
      tripIds.add(id);
      if (!routeIds.has(col(f, c, "route_id"))) unknownRouteRefs++;
      if (names.includes("calendar.txt") || names.includes("calendar_dates.txt")) {
        if (!serviceIds.has(col(f, c, "service_id"))) unknownServiceRefs++;
      }
      const sh = col(f, c, "shape_id");
      if (sh && names.includes("shapes.txt") && !shapeIds.has(sh)) unknownShapeRefs++;
    });
    files["trips.txt"].rows = info.rows;
  }

  // Stop times
  let stopTimeRows = 0;
  let unknownTripRefs = 0;
  let unknownStopRefs = 0;
  let invalidTimes = 0;
  const tripsWithStops = new Set<string>();
  if (names.includes("stop_times.txt")) {
    const info = parseTable(entries["stop_times.txt"], (f, c) => {
      stopTimeRows++;
      countMissing(
        missingValues,
        "stop_times.txt",
        ["trip_id", "stop_id", "stop_sequence", "arrival_time", "departure_time"],
        f,
        c,
      );
      const tid = col(f, c, "trip_id");
      const sid = col(f, c, "stop_id");
      if (!tripIds.has(tid)) {
        unknownTripRefs++;
        return;
      }
      tripsWithStops.add(tid);
      if (!stopIds.has(sid)) unknownStopRefs++;
      if (parseGtfsTime(col(f, c, "arrival_time")) === null && parseGtfsTime(col(f, c, "departure_time")) === null) {
        invalidTimes++;
      }
    });
    files["stop_times.txt"].rows = info.rows;
  }

  // Integrity rules
  integrity.duplicateStopIds = dupStops;
  integrity.duplicateRouteIds = dupRoutes;
  integrity.duplicateTripIds = dupTrips;
  integrity.badStopCoordinates = badCoords;
  integrity.unknownRouteRefs = unknownRouteRefs;
  integrity.unknownServiceRefs = unknownServiceRefs;
  integrity.unknownShapeRefs = unknownShapeRefs;
  integrity.unknownTripRefsInStopTimes = unknownTripRefs;
  integrity.unknownStopRefsInStopTimes = unknownStopRefs;
  integrity.invalidTimeRows = invalidTimes;
  integrity.tripsWithoutStopTimes = Math.max(0, tripIds.size - tripsWithStops.size);

  if (zip) {
    const pct = (n: number, total: number) => (total === 0 ? 0 : n / total);
    if (pct(unknownTripRefs + unknownStopRefs, stopTimeRows) > 0.01) {
      errors.push(
        `stop_times.txt has ${(unknownTripRefs + unknownStopRefs).toLocaleString()} rows referencing unknown trips or stops (more than 1%).`,
      );
    } else if (unknownTripRefs + unknownStopRefs > 0) {
      warnings.push(`${(unknownTripRefs + unknownStopRefs).toLocaleString()} stop_times rows reference unknown trips or stops and will be skipped.`);
    }
    if (pct(unknownRouteRefs, tripIds.size) > 0.01) {
      errors.push(`${unknownRouteRefs.toLocaleString()} trips reference unknown routes (more than 1%).`);
    } else if (unknownRouteRefs > 0) {
      warnings.push(`${unknownRouteRefs} trips reference unknown routes and will be skipped.`);
    }
    if (unknownServiceRefs > 0) warnings.push(`${unknownServiceRefs} trips reference services missing from the calendar.`);
    if (unknownShapeRefs > 0) warnings.push(`${unknownShapeRefs} trips reference shape IDs missing from shapes.txt.`);
  }
  if (dupStops + dupRoutes + dupTrips > 0) warnings.push("Duplicate identifiers were found; the first occurrence is kept.");
  if (badCoords > 0) warnings.push(`${badCoords} stops have missing or invalid coordinates and are excluded from location search.`);
  if (invalidTimes > 0) warnings.push(`${invalidTimes} stop_times rows have no valid time and will be skipped.`);
  if (tripIds.size - tripsWithStops.size > 0) warnings.push(`${tripIds.size - tripsWithStops.size} trips have no stop times.`);

  stats.agencies = files["agency.txt"]?.rows ?? 0;
  stats.stops = stopIds.size;
  stats.routesTotal = routeIds.size;
  stats.busRoutes = busRouteIds.size;
  stats.nonBusRoutesExcluded = nonBusRoutes;
  stats.trips = tripIds.size;
  stats.stopTimes = stopTimeRows;
  stats.shapes = shapeIds.size;
  stats.shapePoints = shapePoints;
  stats.services = serviceIds.size;
  stats.serviceStart = minStart || null;
  stats.serviceEnd = maxEnd || null;

  return {
    kind,
    valid: errors.length === 0,
    errors,
    warnings,
    files,
    stats,
    integrity,
    missingValues,
    checkedAt: new Date().toISOString(),
  };
}

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Replaces the active bus timetable with a full GTFS ZIP. Runs in one transaction. */
export async function importGtfsZip(path: string, progress: Progress): Promise<Record<string, number>> {
  await progress("Reading GTFS archive", 3);
  const entries = await readGtfsEntries(path);
  const report = buildGtfsReport(entries, "zip");
  if (!report.valid) throw new Error(`GTFS validation failed: ${report.errors.join(" ")}`);

  await progress("Parsing stops and bus routes", 8);
  const stopRows: {
    stopId: string;
    stopCode: string | null;
    name: string;
    normName: string;
    lat: number;
    lon: number;
  }[] = [];
  const stopIdx = new Map<string, number>();
  parseTable(entries["stops.txt"], (f, c) => {
    const id = col(f, c, "stop_id");
    if (!id || stopIdx.has(id)) return;
    const lat = Number(col(f, c, "stop_lat"));
    const lon = Number(col(f, c, "stop_lon"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const name = col(f, c, "stop_name") || id;
    stopIdx.set(id, stopRows.length);
    stopRows.push({
      stopId: id,
      stopCode: col(f, c, "stop_code") || null,
      name,
      normName: normalizeName(name) || id.toLowerCase(),
      lat,
      lon,
    });
  });

  const routeRows: {
    routeId: string;
    agencyId: string | null;
    shortName: string;
    longName: string | null;
    description: string | null;
    routeType: number;
  }[] = [];
  const busRouteIds = new Set<string>();
  parseTable(entries["routes.txt"], (f, c) => {
    const id = col(f, c, "route_id");
    const type = Number(col(f, c, "route_type"));
    if (!id || !isBusRouteType(type) || busRouteIds.has(id)) return;
    busRouteIds.add(id);
    routeRows.push({
      routeId: id,
      agencyId: col(f, c, "agency_id") || null,
      shortName: col(f, c, "route_short_name") || col(f, c, "route_long_name") || id,
      longName: col(f, c, "route_long_name") || null,
      description: col(f, c, "route_desc") || null,
      routeType: type,
    });
  });

  const tripRows: {
    tripId: string;
    routeId: string;
    serviceId: string;
    headsign: string | null;
    directionId: number | null;
    shapeId: string | null;
    stopCount: number | null;
    firstDep: number | null;
    lastArr: number | null;
  }[] = [];
  const tripIdx = new Map<string, number>();
  parseTable(entries["trips.txt"], (f, c) => {
    const id = col(f, c, "trip_id");
    const rid = col(f, c, "route_id");
    if (!id || !busRouteIds.has(rid) || tripIdx.has(id)) return;
    tripIdx.set(id, tripRows.length);
    const dir = col(f, c, "direction_id");
    tripRows.push({
      tripId: id,
      routeId: rid,
      serviceId: col(f, c, "service_id"),
      headsign: col(f, c, "trip_headsign") || null,
      directionId: dir === "" ? null : Number(dir),
      shapeId: col(f, c, "shape_id") || null,
      stopCount: null,
      firstDep: null,
      lastArr: null,
    });
  });

  const shapeMap = new Map<string, { seq: number; lat: number; lon: number }[]>();
  if (entries["shapes.txt"]) {
    parseTable(entries["shapes.txt"], (f, c) => {
      const id = col(f, c, "shape_id");
      const lat = Number(col(f, c, "shape_pt_lat"));
      const lon = Number(col(f, c, "shape_pt_lon"));
      const seq = Number(col(f, c, "shape_pt_sequence"));
      if (!id || !Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(seq)) return;
      let arr = shapeMap.get(id);
      if (!arr) {
        arr = [];
        shapeMap.set(id, arr);
      }
      arr.push({ seq, lat, lon });
    });
  }
  const shapeRows = [...shapeMap.entries()].map(([id, pts]) => {
    pts.sort((a, b) => a.seq - b.seq);
    const coords = pts.map((p) => [round6(p.lat), round6(p.lon)]);
    return { shapeId: id, points: coords, pointCount: coords.length };
  });

  const calRows: {
    serviceId: string;
    days: string;
    startDate: string;
    endDate: string;
  }[] = [];
  if (entries["calendar.txt"]) {
    parseTable(entries["calendar.txt"], (f, c) => {
      const sid = col(f, c, "service_id");
      if (!sid) return;
      calRows.push({
        serviceId: sid,
        days: DAY_COLUMNS.map((d) => (col(f, c, d) === "1" ? "1" : "0")).join(""),
        startDate: col(f, c, "start_date"),
        endDate: col(f, c, "end_date"),
      });
    });
  }
  const cdRows: { serviceId: string; date: string; exceptionType: number }[] = [];
  if (entries["calendar_dates.txt"]) {
    const seen = new Set<string>();
    parseTable(entries["calendar_dates.txt"], (f, c) => {
      const sid = col(f, c, "service_id");
      const date = col(f, c, "date");
      const et = Number(col(f, c, "exception_type"));
      if (!sid || !date || (et !== 1 && et !== 2)) return;
      const key = `${sid}|${date}`;
      if (seen.has(key)) return;
      seen.add(key);
      cdRows.push({ serviceId: sid, date, exceptionType: et });
    });
  }

  // Stop times are kept in typed arrays to keep memory low for ~2.4M rows.
  const stTrip: number[] = [];
  const stStop: number[] = [];
  const stSeq: number[] = [];
  const stArr: number[] = [];
  const stDep: number[] = [];
  let skippedStopTimes = 0;
  await progress("Parsing stop times", 12);
  parseTable(entries["stop_times.txt"], (f, c) => {
    const ti = tripIdx.get(col(f, c, "trip_id"));
    const si = stopIdx.get(col(f, c, "stop_id"));
    const seq = Number(col(f, c, "stop_sequence"));
    const a = parseGtfsTime(col(f, c, "arrival_time"));
    const d = parseGtfsTime(col(f, c, "departure_time"));
    const arr = a ?? d;
    const dep = d ?? a;
    if (ti === undefined || si === undefined || !Number.isFinite(seq) || arr === null || dep === null) {
      skippedStopTimes++;
      return;
    }
    stTrip.push(ti);
    stStop.push(si);
    stSeq.push(seq);
    stArr.push(arr);
    stDep.push(dep);
  });

  const total = stTrip.length;
  await progress("Writing timetable to the database", 20);
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`TRUNCATE TABLE bus_stop_times, bus_trips, bus_shapes, bus_calendars, bus_calendar_dates, bus_routes, bus_stops`,
    );
    for (const b of chunks(stopRows, 2000)) await tx.insert(busStops).values(b).onConflictDoNothing();
    for (const b of chunks(routeRows, 2000)) await tx.insert(busRoutes).values(b).onConflictDoNothing();
    for (const b of chunks(calRows, 2000)) await tx.insert(busCalendars).values(b).onConflictDoNothing();
    for (const b of chunks(cdRows, 2000)) await tx.insert(busCalendarDates).values(b).onConflictDoNothing();
    for (const b of chunks(shapeRows, 200)) await tx.insert(busShapes).values(b).onConflictDoNothing();
    for (const b of chunks(tripRows, 2000)) await tx.insert(busTrips).values(b).onConflictDoNothing();
    for (let i = 0; i < total; i += 2000) {
      const end = Math.min(total, i + 2000);
      const rows: (typeof busStopTimes.$inferInsert)[] = [];
      for (let k = i; k < end; k++) {
        rows.push({
          tripId: tripRows[stTrip[k]].tripId,
          stopSequence: stSeq[k],
          stopId: stopRows[stStop[k]].stopId,
          arrSec: stArr[k],
          depSec: stDep[k],
        });
      }
      await tx.insert(busStopTimes).values(rows).onConflictDoNothing();
      if ((i / 2000) % 60 === 0) {
        await progress(`Stop times ${end.toLocaleString()} of ${total.toLocaleString()}`, 20 + Math.round((end / total) * 65));
      }
    }
    await tx.execute(
      sql`UPDATE bus_trips t SET stop_count = s.n, first_dep = s.fd, last_arr = s.la
          FROM (SELECT trip_id, COUNT(*)::int AS n, MIN(dep_sec)::int AS fd, MAX(arr_sec)::int AS la
                FROM bus_stop_times GROUP BY trip_id) s
          WHERE t.trip_id = s.trip_id`,
    );
  });

  await progress("Finalising", 95);
  return {
    stops: stopRows.length,
    busRoutes: routeRows.length,
    trips: tripRows.length,
    stopTimes: total,
    skippedStopTimes,
    shapes: shapeRows.length,
    calendars: calRows.length,
    calendarDates: cdRows.length,
    warnings: report.warnings.length,
  };
}

/** Upserts the rows of one individual GTFS text file into the existing timetable tables. */
export async function importGtfsSingleFile(
  path: string,
  fileName: string,
  progress: Progress,
): Promise<Record<string, number>> {
  const entries = await readGtfsEntries(path, fileName);
  const bytes = entries[fileName];
  if (!bytes) throw new Error(`${fileName} could not be read from the upload.`);
  const report = buildGtfsReport({ [fileName]: bytes }, "file");
  if (!report.valid) throw new Error(`GTFS file validation failed: ${report.errors.join(" ")}`);
  await progress(`Upserting ${fileName}`, 10);
  const counts: Record<string, number> = {};

  if (fileName === "stops.txt") {
    const rows: (typeof busStops.$inferInsert)[] = [];
    parseTable(bytes, (f, c) => {
      const id = col(f, c, "stop_id");
      const lat = Number(col(f, c, "stop_lat"));
      const lon = Number(col(f, c, "stop_lon"));
      if (!id || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
      const name = col(f, c, "stop_name") || id;
      rows.push({ stopId: id, stopCode: col(f, c, "stop_code") || null, name, normName: normalizeName(name) || id.toLowerCase(), lat, lon });
    });
    for (const b of chunks(rows, 1000)) {
      await db.insert(busStops).values(b).onConflictDoUpdate({
        target: busStops.stopId,
        set: {
          stopCode: sql`excluded.stop_code`,
          name: sql`excluded.name`,
          normName: sql`excluded.norm_name`,
          lat: sql`excluded.lat`,
          lon: sql`excluded.lon`,
        },
      });
    }
    counts.stopsUpserted = rows.length;
  } else if (fileName === "routes.txt") {
    const rows: (typeof busRoutes.$inferInsert)[] = [];
    parseTable(bytes, (f, c) => {
      const id = col(f, c, "route_id");
      const type = Number(col(f, c, "route_type"));
      if (!id || !isBusRouteType(type)) return;
      rows.push({
        routeId: id,
        agencyId: col(f, c, "agency_id") || null,
        shortName: col(f, c, "route_short_name") || col(f, c, "route_long_name") || id,
        longName: col(f, c, "route_long_name") || null,
        description: col(f, c, "route_desc") || null,
        routeType: type,
      });
    });
    for (const b of chunks(rows, 1000)) {
      await db.insert(busRoutes).values(b).onConflictDoUpdate({
        target: busRoutes.routeId,
        set: {
          agencyId: sql`excluded.agency_id`,
          shortName: sql`excluded.short_name`,
          longName: sql`excluded.long_name`,
          description: sql`excluded.description`,
          routeType: sql`excluded.route_type`,
        },
      });
    }
    counts.busRoutesUpserted = rows.length;
    counts.nonBusRowsSkipped = 0;
  } else if (fileName === "trips.txt") {
    const known = new Set((await db.execute<{ route_id: string }>(sql`SELECT route_id FROM bus_routes`)).rows.map((r) => r.route_id));
    const rows: (typeof busTrips.$inferInsert)[] = [];
    let skipped = 0;
    parseTable(bytes, (f, c) => {
      const id = col(f, c, "trip_id");
      const rid = col(f, c, "route_id");
      if (!id) return;
      if (!known.has(rid)) {
        skipped++;
        return;
      }
      const dir = col(f, c, "direction_id");
      rows.push({
        tripId: id,
        routeId: rid,
        serviceId: col(f, c, "service_id"),
        headsign: col(f, c, "trip_headsign") || null,
        directionId: dir === "" ? null : Number(dir),
        shapeId: col(f, c, "shape_id") || null,
      });
    });
    for (const b of chunks(rows, 1000)) {
      await db.insert(busTrips).values(b).onConflictDoUpdate({
        target: busTrips.tripId,
        set: {
          routeId: sql`excluded.route_id`,
          serviceId: sql`excluded.service_id`,
          headsign: sql`excluded.headsign`,
          directionId: sql`excluded.direction_id`,
          shapeId: sql`excluded.shape_id`,
        },
      });
    }
    counts.tripsUpserted = rows.length;
    counts.tripsSkippedUnknownRoute = skipped;
  } else if (fileName === "stop_times.txt") {
    const trips = new Set((await db.execute<{ trip_id: string }>(sql`SELECT trip_id FROM bus_trips`)).rows.map((r) => r.trip_id));
    const stops = new Set((await db.execute<{ stop_id: string }>(sql`SELECT stop_id FROM bus_stops`)).rows.map((r) => r.stop_id));
    const rows: (typeof busStopTimes.$inferInsert)[] = [];
    let skipped = 0;
    parseTable(bytes, (f, c) => {
      const tid = col(f, c, "trip_id");
      const sid = col(f, c, "stop_id");
      const seq = Number(col(f, c, "stop_sequence"));
      const a = parseGtfsTime(col(f, c, "arrival_time"));
      const d = parseGtfsTime(col(f, c, "departure_time"));
      const arr = a ?? d;
      const dep = d ?? a;
      if (!trips.has(tid) || !stops.has(sid) || !Number.isFinite(seq) || arr === null || dep === null) {
        skipped++;
        return;
      }
      rows.push({ tripId: tid, stopSequence: seq, stopId: sid, arrSec: arr, depSec: dep });
    });
    for (const b of chunks(rows, 2000)) {
      await db.insert(busStopTimes).values(b).onConflictDoUpdate({
        target: [busStopTimes.tripId, busStopTimes.stopSequence],
        set: { stopId: sql`excluded.stop_id`, arrSec: sql`excluded.arr_sec`, depSec: sql`excluded.dep_sec` },
      });
    }
    await db.execute(
      sql`UPDATE bus_trips t SET stop_count = s.n, first_dep = s.fd, last_arr = s.la
          FROM (SELECT trip_id, COUNT(*)::int AS n, MIN(dep_sec)::int AS fd, MAX(arr_sec)::int AS la
                FROM bus_stop_times GROUP BY trip_id) s WHERE t.trip_id = s.trip_id`,
    );
    counts.stopTimesUpserted = rows.length;
    counts.stopTimesSkipped = skipped;
  } else if (fileName === "calendar.txt") {
    const rows: (typeof busCalendars.$inferInsert)[] = [];
    parseTable(bytes, (f, c) => {
      const sid = col(f, c, "service_id");
      if (!sid) return;
      rows.push({
        serviceId: sid,
        days: DAY_COLUMNS.map((d) => (col(f, c, d) === "1" ? "1" : "0")).join(""),
        startDate: col(f, c, "start_date"),
        endDate: col(f, c, "end_date"),
      });
    });
    for (const b of chunks(rows, 1000)) {
      await db.insert(busCalendars).values(b).onConflictDoUpdate({
        target: busCalendars.serviceId,
        set: { days: sql`excluded.days`, startDate: sql`excluded.start_date`, endDate: sql`excluded.end_date` },
      });
    }
    counts.calendarsUpserted = rows.length;
  } else if (fileName === "calendar_dates.txt") {
    const rows: (typeof busCalendarDates.$inferInsert)[] = [];
    parseTable(bytes, (f, c) => {
      const sid = col(f, c, "service_id");
      const date = col(f, c, "date");
      const et = Number(col(f, c, "exception_type"));
      if (sid && date && (et === 1 || et === 2)) rows.push({ serviceId: sid, date, exceptionType: et });
    });
    for (const b of chunks(rows, 1000)) {
      await db.insert(busCalendarDates).values(b).onConflictDoUpdate({
        target: [busCalendarDates.serviceId, busCalendarDates.date],
        set: { exceptionType: sql`excluded.exception_type` },
      });
    }
    counts.calendarDatesUpserted = rows.length;
  } else if (fileName === "shapes.txt") {
    const map = new Map<string, { seq: number; lat: number; lon: number }[]>();
    parseTable(bytes, (f, c) => {
      const id = col(f, c, "shape_id");
      const lat = Number(col(f, c, "shape_pt_lat"));
      const lon = Number(col(f, c, "shape_pt_lon"));
      const seq = Number(col(f, c, "shape_pt_sequence"));
      if (!id || !Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(seq)) return;
      let arr = map.get(id);
      if (!arr) {
        arr = [];
        map.set(id, arr);
      }
      arr.push({ seq, lat, lon });
    });
    const rows = [...map.entries()].map(([id, pts]) => {
      pts.sort((a, b) => a.seq - b.seq);
      const coords = pts.map((p) => [round6(p.lat), round6(p.lon)]);
      return { shapeId: id, points: coords, pointCount: coords.length };
    });
    for (const b of chunks(rows, 200)) {
      await db.insert(busShapes).values(b).onConflictDoUpdate({
        target: busShapes.shapeId,
        set: { points: sql`excluded.points`, pointCount: sql`excluded.point_count` },
      });
    }
    counts.shapesUpserted = rows.length;
  } else {
    counts.validatedOnly = 1;
  }
  await progress("Finalising", 95);
  return counts;
}
