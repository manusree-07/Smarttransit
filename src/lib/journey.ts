import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { busShapes, busStops } from "@/db/schema";
import { CROWD_LEVELS, type CrowdKey } from "./crowd-levels";
import { getActiveModel, predictRouteHour, type LoadedModel } from "./crowd-model";
import { pgArr } from "./http";
import { nearbyStops } from "./stops";
import { isMetroName } from "./bus-only";
import { compactDate, haversineM, mondayIndex, round, timeToSeconds } from "./util";

/* ------------------------------------------------------------------ */
/* Types                                                                */
/* ------------------------------------------------------------------ */
export type LatLon = { lat: number; lon: number };

export type StopRef = {
  id: string;
  name: string;
  lat: number;
  lon: number;
  seq: number;
  arrSec: number;
  depSec: number;
};

export type CrowdInfo = {
  status: "available" | "unavailable";
  key: CrowdKey;
  label: string;
  hour: number;
  predictedPassengers: number | null;
  perBus: number | null;
  tripsInHour: number | null;
  reason: string | null;
};

export type LegDetail = {
  tripId: string;
  routeId: string;
  routeName: string;
  routeLongName: string | null;
  headsign: string | null;
  shapeId: string | null;
  board: StopRef;
  alight: StopRef;
  depSec: number;
  arrSec: number;
  inVehicleMin: number;
  stopsBetween: number;
  intermediate: StopRef[];
  distanceM: number;
  distanceSource: "shape" | "stops";
  crowd: CrowdInfo;
};

export type TransferInfo = { stop: StopRef; arrSec: number; depSec: number; waitMin: number };

export type JourneyOption = {
  id: string;
  type: "direct" | "connecting";
  depSec: number;
  arrSec: number;
  durationMin: number;
  inVehicleMin: number;
  waitMin: number;
  transfers: number;
  legs: LegDetail[];
  transfer: TransferInfo | null;
  walkFromM: number;
  walkToM: number;
  distanceM: number;
  crowd: CrowdInfo;
  crowdAvailable: boolean;
};

export type EndpointInfo = {
  label: string;
  kind: "stop" | "point";
  point: LatLon;
  stops: { id: string; name: string; lat: number; lon: number; routes: number; walkM: number }[];
};

export const CONNECTION_RULES = {
  minTransferSec: 180,
  maxWaitSec: 3600,
  maxTransferWalkM: 400,
  maxLegSec: 7200,
  connectingLimit: 200,
  directLimit: 500,
};

/* ------------------------------------------------------------------ */
/* Endpoints                                                            */
/* ------------------------------------------------------------------ */
export async function expandEndpoint(input: {
  stopId?: string;
  point?: LatLon;
  label?: string | null;
}): Promise<EndpointInfo | { error: string }> {
  let center: LatLon;
  let label = (input.label ?? "").trim();
  let kind: "stop" | "point";
  if (input.stopId) {
    const rows = await db.select().from(busStops).where(eq(busStops.stopId, input.stopId)).limit(1);
    const s = rows[0];
    if (!s) return { error: `Stop "${input.stopId}" is not in the Delhi bus stop database.` };
    center = { lat: s.lat, lon: s.lon };
    label = label || s.name;
    kind = "stop";
  } else if (input.point) {
    center = input.point;
    label = label || "Selected location";
    kind = "point";
  } else {
    return { error: "Origin or destination is missing." };
  }
  const radius = kind === "stop" ? 300 : 500;
  const near = await nearbyStops(center.lat, center.lon, radius, 12);
  if (near.length === 0) {
    return {
      error: `No bus stop with scheduled service was found within ${radius} m of ${label}. Try a nearby landmark or choose a point on the map.`,
    };
  }
  return {
    label,
    kind,
    point: center,
    stops: near.map((s) => ({
      id: s.id,
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      routes: s.routes,
      walkM: Math.round(haversineM(center.lat, center.lon, s.lat, s.lon)),
    })),
  };
}

function endpointWalk(endpoint: EndpointInfo, stopId: string): number {
  return endpoint.stops.find((s) => s.id === stopId)?.walkM ?? 0;
}

/* ------------------------------------------------------------------ */
/* Calendar                                                             */
/* ------------------------------------------------------------------ */
export async function activeServiceIds(date: string): Promise<string[]> {
  const ymd = compactDate(date);
  const dow = mondayIndex(date) + 1;
  const r = await db.execute<{ service_id: string }>(
    sql`SELECT c.service_id FROM bus_calendars c
        WHERE c.start_date <= ${ymd} AND c.end_date >= ${ymd} AND substr(c.days, ${dow}, 1) = '1'
          AND NOT EXISTS (SELECT 1 FROM bus_calendar_dates d
                          WHERE d.service_id = c.service_id AND d.date = ${ymd} AND d.exception_type = 2)
        UNION
        SELECT d.service_id FROM bus_calendar_dates d WHERE d.date = ${ymd} AND d.exception_type = 1`,
  );
  return r.rows.map((x) => x.service_id);
}

/* ------------------------------------------------------------------ */
/* Trip data loaders                                                    */
/* ------------------------------------------------------------------ */
type TripInfo = {
  tripId: string;
  routeId: string;
  routeName: string;
  routeLongName: string | null;
  headsign: string | null;
  shapeId: string | null;
};

type TripStop = { seq: number; stopId: string; name: string; lat: number; lon: number; arrSec: number; depSec: number };

async function loadTripInfo(tripIds: string[]): Promise<Map<string, TripInfo>> {
  const map = new Map<string, TripInfo>();
  if (tripIds.length === 0) return map;
  const r = await db.execute<{
    trip_id: string;
    route_id: string;
    short_name: string;
    long_name: string | null;
    headsign: string | null;
    shape_id: string | null;
  }>(
    sql`SELECT t.trip_id, t.route_id, r.short_name, r.long_name, t.headsign, t.shape_id
        FROM bus_trips t JOIN bus_routes r ON r.route_id = t.route_id
        WHERE t.trip_id = ANY(${pgArr(tripIds)}::text[])`,
  );
  for (const x of r.rows) {
    map.set(x.trip_id, {
      tripId: x.trip_id,
      routeId: x.route_id,
      routeName: x.short_name,
      routeLongName: x.long_name,
      headsign: x.headsign,
      shapeId: x.shape_id,
    });
  }
  return map;
}

async function loadTripStops(tripIds: string[]): Promise<Map<string, TripStop[]>> {
  const map = new Map<string, TripStop[]>();
  if (tripIds.length === 0) return map;
  const r = await db.execute<{
    trip_id: string;
    stop_sequence: number;
    stop_id: string;
    arr_sec: number;
    dep_sec: number;
    name: string;
    lat: number;
    lon: number;
  }>(
    sql`SELECT st.trip_id, st.stop_sequence, st.stop_id, st.arr_sec, st.dep_sec, s.name, s.lat, s.lon
        FROM bus_stop_times st JOIN bus_stops s ON s.stop_id = st.stop_id
        WHERE st.trip_id = ANY(${pgArr(tripIds)}::text[])
        ORDER BY st.trip_id, st.stop_sequence`,
  );
  for (const x of r.rows) {
    let arr = map.get(x.trip_id);
    if (!arr) {
      arr = [];
      map.set(x.trip_id, arr);
    }
    arr.push({
      seq: x.stop_sequence,
      stopId: x.stop_id,
      name: x.name,
      lat: x.lat,
      lon: x.lon,
      arrSec: x.arr_sec,
      depSec: x.dep_sec,
    });
  }
  return map;
}

async function loadShapes(ids: string[]): Promise<Map<string, [number, number][]>> {
  const map = new Map<string, [number, number][]>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return map;
  const r = await db.execute<{ shape_id: string; points: [number, number][] }>(
    sql`SELECT shape_id, points FROM bus_shapes WHERE shape_id = ANY(${pgArr(unique)}::text[])`,
  );
  for (const x of r.rows) map.set(x.shape_id, x.points);
  return map;
}

/* ------------------------------------------------------------------ */
/* Leg construction                                                     */
/* ------------------------------------------------------------------ */
function toRef(s: TripStop): StopRef {
  return { id: s.stopId, name: s.name, lat: s.lat, lon: s.lon, seq: s.seq, arrSec: s.arrSec, depSec: s.depSec };
}

function nearestIndex(points: [number, number][], lat: number, lon: number): number {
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

/** Distance along the GTFS shape between boarding and alighting stops (falls back to stop chain). */
function legDistance(
  stops: TripStop[],
  boardSeq: number,
  alightSeq: number,
  shape: [number, number][] | undefined,
): { m: number; source: "shape" | "stops" } {
  const a = stops.find((s) => s.seq === boardSeq);
  const b = stops.find((s) => s.seq === alightSeq);
  if (a && b && shape && shape.length > 1) {
    const i = nearestIndex(shape, a.lat, a.lon);
    const j = nearestIndex(shape, b.lat, b.lon);
    const lo = Math.min(i, j);
    const hi = Math.max(i, j);
    let m = 0;
    for (let k = lo; k < hi; k++) m += haversineM(shape[k][0], shape[k][1], shape[k + 1][0], shape[k + 1][1]);
    return { m, source: "shape" };
  }
  let m = 0;
  let prev: TripStop | null = null;
  for (const s of stops) {
    if (s.seq < boardSeq || s.seq > alightSeq) continue;
    if (prev) m += haversineM(prev.lat, prev.lon, s.lat, s.lon);
    prev = s;
  }
  return { m, source: "stops" };
}

export function crowdInfo(model: LoadedModel | null, routeId: string, depSec: number, dow: number): CrowdInfo {
  const hour = Math.floor(depSec / 3600) % 24;
  const unavailable = (reason: string, tripsInHour: number | null = null): CrowdInfo => ({
    status: "unavailable",
    key: "unavailable",
    label: CROWD_LEVELS.unavailable.label,
    hour,
    predictedPassengers: null,
    perBus: null,
    tripsInHour,
    reason,
  });
  if (!model) return unavailable("Crowd prediction model not trained");
  const pr = predictRouteHour(model, routeId, hour, dow);
  if (!pr.available) return unavailable(pr.reason, pr.tripsInHour);
  return {
    status: "available",
    key: pr.category,
    label: CROWD_LEVELS[pr.category].label,
    hour,
    predictedPassengers: pr.predictedPassengers,
    perBus: pr.perBus,
    tripsInHour: pr.tripsInHour,
    reason: null,
  };
}

function buildLeg(
  tripId: string,
  boardSeq: number,
  alightSeq: number,
  info: TripInfo,
  stops: TripStop[],
  shape: [number, number][] | undefined,
  model: LoadedModel | null,
  dow: number,
): LegDetail | null {
  const bi = stops.findIndex((s) => s.seq === boardSeq);
  const ai = stops.findIndex((s) => s.seq === alightSeq);
  if (bi < 0 || ai < 0 || ai <= bi) return null;
  const b = stops[bi];
  const a = stops[ai];
  const between = stops.slice(bi + 1, ai);
  const dist = legDistance(stops, boardSeq, alightSeq, shape);
  return {
    tripId,
    routeId: info.routeId,
    routeName: info.routeName,
    routeLongName: info.routeLongName,
    headsign: info.headsign,
    shapeId: info.shapeId,
    board: toRef(b),
    alight: toRef(a),
    depSec: b.depSec,
    arrSec: a.arrSec,
    inVehicleMin: round((a.arrSec - b.depSec) / 60, 1),
    stopsBetween: between.length,
    intermediate: between.filter((s) => !isMetroName(s.name)).map(toRef),
    distanceM: Math.round(dist.m),
    distanceSource: dist.source,
    crowd: crowdInfo(model, info.routeId, b.depSec, dow),
  };
}

function combineCrowd(legs: LegDetail[]): CrowdInfo {
  const missing = legs.find((l) => l.crowd.status === "unavailable");
  if (missing) {
    return {
      ...missing.crowd,
      reason: missing.crowd.reason ?? "Crowd data unavailable for one or more legs",
    };
  }
  return legs.reduce((worst, l) => (CROWD_LEVELS[l.crowd.key].rank > CROWD_LEVELS[worst.crowd.key].rank ? l : worst), legs[0])
    .crowd;
}

function buildOption(
  id: string,
  type: "direct" | "connecting",
  legs: LegDetail[],
  transfer: TransferInfo | null,
  walkFromM: number,
  walkToM: number,
): JourneyOption {
  const depSec = legs[0].depSec;
  const arrSec = legs[legs.length - 1].arrSec;
  const inVehicle = legs.reduce((s, l) => s + l.inVehicleMin, 0);
  const durationMin = round((arrSec - depSec) / 60, 1);
  const crowd = combineCrowd(legs);
  return {
    id,
    type,
    depSec,
    arrSec,
    durationMin,
    inVehicleMin: round(inVehicle, 1),
    waitMin: round(Math.max(0, durationMin - inVehicle), 1),
    transfers: legs.length - 1,
    legs,
    transfer,
    walkFromM,
    walkToM,
    distanceM: legs.reduce((s, l) => s + l.distanceM, 0),
    crowd,
    crowdAvailable: crowd.status === "available",
  };
}

/* ------------------------------------------------------------------ */
/* Search                                                               */
/* ------------------------------------------------------------------ */
type DirectRow = {
  trip_id: string;
  oseq: number;
  ostop: string;
  dep: number;
  dseq: number;
  dstop: string;
  arr: number;
};

type ConnRow = {
  t1: string;
  s1o: number;
  o1: string;
  dep1: number;
  s1x: number;
  x1: string;
  arr1: number;
  xlat: number;
  xlon: number;
  r1: string;
  t2: string;
  s2y: number;
  y2: string;
  dep2: number;
  s2z: number;
  z2: string;
  arr2: number;
  ylat: number;
  ylon: number;
  r2: string;
};

export type SearchParams = {
  origin: EndpointInfo;
  destination: EndpointInfo;
  date: string;
  time: string;
  windowMin: number;
};

export type SearchResponse = {
  options: JourneyOption[];
  directCount: number;
  connectingCount: number;
  activeServices: number;
  modelAvailable: boolean;
  windowMin: number;
  message: string | null;
};

/** Finds every direct and one-transfer bus journey between the two endpoint clusters. */
export async function searchJourneys(p: SearchParams): Promise<SearchResponse> {
  const depFrom = timeToSeconds(p.time);
  const depTo = depFrom + p.windowMin * 60;
  const dow = mondayIndex(p.date);
  const services = await activeServiceIds(p.date);
  const model = await getActiveModel();
  const modelAvailable = model !== null;
  if (services.length === 0) {
    return {
      options: [],
      directCount: 0,
      connectingCount: 0,
      activeServices: 0,
      modelAvailable,
      windowMin: p.windowMin,
      message: "No bus service is scheduled on the selected date.",
    };
  }
  const fromA = pgArr(p.origin.stops.map((s) => s.id));
  const toA = pgArr(p.destination.stops.map((s) => s.id));
  const svcA = pgArr(services);

  const dirRes = await db.execute<DirectRow>(
    sql`SELECT o.trip_id, o.stop_sequence AS oseq, o.stop_id AS ostop, o.dep_sec AS dep,
               d.stop_sequence AS dseq, d.stop_id AS dstop, d.arr_sec AS arr
        FROM bus_stop_times o
        JOIN bus_trips tr ON tr.trip_id = o.trip_id
        JOIN bus_stop_times d ON d.trip_id = o.trip_id AND d.stop_sequence > o.stop_sequence
                             AND d.stop_id = ANY(${toA}::text[])
        WHERE o.stop_id = ANY(${fromA}::text[])
          AND o.dep_sec BETWEEN ${depFrom} AND ${depTo}
          AND tr.service_id = ANY(${svcA}::text[])
        ORDER BY o.dep_sec
        LIMIT 4000`,
  );

  const connRes = await db.execute<ConnRow>(
    sql`WITH leg1 AS (
          SELECT o.trip_id AS t1, o.stop_sequence AS s1o, o.stop_id AS o1, o.dep_sec AS dep1,
                 x.stop_sequence AS s1x, x.stop_id AS x1, x.arr_sec AS arr1,
                 sx.lat AS xlat, sx.lon AS xlon, sx.norm_name AS xn, tr.route_id AS r1
          FROM bus_stop_times o
          JOIN bus_trips tr ON tr.trip_id = o.trip_id
          JOIN bus_stop_times x ON x.trip_id = o.trip_id AND x.stop_sequence > o.stop_sequence
          JOIN bus_stops sx ON sx.stop_id = x.stop_id
          WHERE o.stop_id = ANY(${fromA}::text[])
            AND o.dep_sec BETWEEN ${depFrom} AND ${depTo}
            AND tr.service_id = ANY(${svcA}::text[])
            AND sx.norm_name !~ '(^| )metro( |$)'
            AND x.arr_sec - o.dep_sec <= ${CONNECTION_RULES.maxLegSec}
        ),
        leg2 AS (
          SELECT z.trip_id AS t2, y.stop_sequence AS s2y, y.stop_id AS y2, y.dep_sec AS dep2,
                 z.stop_sequence AS s2z, z.stop_id AS z2, z.arr_sec AS arr2,
                 sy.lat AS ylat, sy.lon AS ylon, sy.norm_name AS yn, tr2.route_id AS r2
          FROM bus_stop_times z
          JOIN bus_trips tr2 ON tr2.trip_id = z.trip_id
          JOIN bus_stop_times y ON y.trip_id = z.trip_id AND y.stop_sequence < z.stop_sequence
          JOIN bus_stops sy ON sy.stop_id = y.stop_id
          WHERE z.stop_id = ANY(${toA}::text[])
            AND tr2.service_id = ANY(${svcA}::text[])
            AND sy.norm_name !~ '(^| )metro( |$)'
            AND y.dep_sec BETWEEN ${depFrom} AND ${depTo + 4 * 3600}
        )
        SELECT l1.t1, l1.s1o, l1.o1, l1.dep1, l1.s1x, l1.x1, l1.arr1, l1.xlat, l1.xlon, l1.r1,
               l2.t2, l2.s2y, l2.y2, l2.dep2, l2.s2z, l2.z2, l2.arr2, l2.ylat, l2.ylon, l2.r2
        FROM leg1 l1
        JOIN leg2 l2 ON l2.yn = l1.xn
        WHERE l1.t1 <> l2.t2 AND l1.r1 <> l2.r2
          AND l2.dep2 - l1.arr1 BETWEEN ${CONNECTION_RULES.minTransferSec} AND ${CONNECTION_RULES.maxWaitSec}
        LIMIT 25000`,
  );

  // Direct: one entry per trip (earliest boarding)
  const directByTrip = new Map<string, DirectRow>();
  for (const r of dirRes.rows) if (!directByTrip.has(r.trip_id)) directByTrip.set(r.trip_id, r);

  // Connecting: keep the earliest arrival per (first trip, second trip) pair
  const connByPair = new Map<string, ConnRow>();
  for (const r of connRes.rows) {
    if (haversineM(r.xlat, r.xlon, r.ylat, r.ylon) > CONNECTION_RULES.maxTransferWalkM) continue;
    const key = `${r.t1}|${r.t2}`;
    const prev = connByPair.get(key);
    if (!prev || r.arr2 < prev.arr2) connByPair.set(key, r);
  }
  const connList = [...connByPair.values()]
    .sort((a, b) => a.arr2 - b.arr2 || a.dep1 - b.dep1)
    .slice(0, CONNECTION_RULES.connectingLimit);
  const directList = [...directByTrip.values()].slice(0, CONNECTION_RULES.directLimit);

  const tripIds = [...new Set([...directList.map((r) => r.trip_id), ...connList.flatMap((r) => [r.t1, r.t2])])];
  const infos = await loadTripInfo(tripIds);
  const stopsByTrip = await loadTripStops(tripIds);
  const shapes = await loadShapes([...infos.values()].map((i) => i.shapeId ?? ""));

  const options: JourneyOption[] = [];
  for (const r of directList) {
    const info = infos.get(r.trip_id);
    const stops = stopsByTrip.get(r.trip_id);
    if (!info || !stops) continue;
    const leg = buildLeg(r.trip_id, r.oseq, r.dseq, info, stops, shapes.get(info.shapeId ?? ""), model, dow);
    if (!leg) continue;
    options.push(
      buildOption(
        `${r.trip_id}~${leg.board.id}~${leg.alight.id}`,
        "direct",
        [leg],
        null,
        endpointWalk(p.origin, leg.board.id),
        endpointWalk(p.destination, leg.alight.id),
      ),
    );
  }

  let connectingCount = 0;
  for (const r of connList) {
    const i1 = infos.get(r.t1);
    const i2 = infos.get(r.t2);
    const s1 = stopsByTrip.get(r.t1);
    const s2 = stopsByTrip.get(r.t2);
    if (!i1 || !i2 || !s1 || !s2) continue;
    const leg1 = buildLeg(r.t1, r.s1o, r.s1x, i1, s1, shapes.get(i1.shapeId ?? ""), model, dow);
    const leg2 = buildLeg(r.t2, r.s2y, r.s2z, i2, s2, shapes.get(i2.shapeId ?? ""), model, dow);
    if (!leg1 || !leg2) continue;
    const transfer: TransferInfo = {
      stop: leg1.alight,
      arrSec: leg1.arrSec,
      depSec: leg2.depSec,
      waitMin: round((leg2.depSec - leg1.arrSec) / 60, 1),
    };
    options.push(
      buildOption(
        `${r.t1}~${leg1.board.id}~${leg1.alight.id}|${r.t2}~${leg2.board.id}~${leg2.alight.id}`,
        "connecting",
        [leg1, leg2],
        transfer,
        endpointWalk(p.origin, leg1.board.id),
        endpointWalk(p.destination, leg2.alight.id),
      ),
    );
    connectingCount++;
  }

  options.sort((a, b) => a.depSec - b.depSec || a.arrSec - b.arrSec);
  const directCount = options.length - connectingCount;
  let message: string | null = null;
  if (options.length === 0) {
    message = "No bus journey found for these locations.";
  }
  return { options, directCount, connectingCount, activeServices: services.length, modelAvailable, windowMin: p.windowMin, message };
}

/** Rebuilds option details from compact keys ("trip~board~alight|trip~board~alight"). */
export async function buildOptionsFromKeys(keys: string[], date: string): Promise<JourneyOption[]> {
  const model = await getActiveModel();
  const dow = mondayIndex(date);
  const parsed = keys.map((k) =>
    k.split("|").map((seg) => {
      const [t, b, a] = seg.split("~");
      return { t: t ?? "", b: b ?? "", a: a ?? "" };
    }),
  );
  const tripIds = [...new Set(parsed.flat().map((l) => l.t))];
  const infos = await loadTripInfo(tripIds);
  const stopsByTrip = await loadTripStops(tripIds);
  const shapes = await loadShapes([...infos.values()].map((i) => i.shapeId ?? ""));
  const out: JourneyOption[] = [];
  for (let k = 0; k < keys.length; k++) {
    const legs: LegDetail[] = [];
    let valid = true;
    for (const l of parsed[k]) {
      const st = stopsByTrip.get(l.t);
      const info = infos.get(l.t);
      if (!st || !info) {
        valid = false;
        break;
      }
      const bi = st.findIndex((s) => s.stopId === l.b);
      if (bi < 0) {
        valid = false;
        break;
      }
      const ai = st.findIndex((s, idx) => idx > bi && s.stopId === l.a);
      if (ai < 0) {
        valid = false;
        break;
      }
      const leg = buildLeg(l.t, st[bi].seq, st[ai].seq, info, st, shapes.get(info.shapeId ?? ""), model, dow);
      if (!leg) {
        valid = false;
        break;
      }
      legs.push(leg);
    }
    if (!valid || legs.length === 0) continue;
    const transfer: TransferInfo | null =
      legs.length > 1
        ? {
            stop: legs[0].alight,
            arrSec: legs[0].arrSec,
            depSec: legs[1].depSec,
            waitMin: round((legs[1].depSec - legs[0].arrSec) / 60, 1),
          }
        : null;
    out.push(buildOption(keys[k], legs.length > 1 ? "connecting" : "direct", legs, transfer, 0, 0));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Recommendations (transparent weighted scoring)                       */
/* ------------------------------------------------------------------ */
export const SCORING = {
  weights: { duration: 0.45, crowd: 0.35, transfers: 0.15, walking: 0.05 },
  crowdScale: { low: 0, medium: 1 / 3, high: 2 / 3, very_high: 1, unavailable: 0.5 } as Record<CrowdKey, number>,
  note: "Score = 0.45 x normalised journey duration + 0.35 x crowd score + 0.15 x transfer score + 0.05 x walking score. Lower is better. Crowd score: Low 0, Medium 0.33, High 0.67, Very High 1; unavailable data is neutral (0.5). Transfer score caps at two transfers. Walking score is walking metres / 1000, capped at 1.",
};

export type RankedOption = { option: JourneyOption; score: number; reason: string };

export function rankOptions(options: JourneyOption[]): {
  fastest: RankedOption | null;
  leastCrowded: RankedOption | null;
  bestOverall: RankedOption | null;
  alternatives: RankedOption[];
} {
  if (options.length === 0) return { fastest: null, leastCrowded: null, bestOverall: null, alternatives: [] };
  const durations = options.map((o) => o.durationMin);
  const minD = Math.min(...durations);
  const maxD = Math.max(...durations);
  const normD = (d: number) => (maxD - minD < 1e-9 ? 0 : (d - minD) / (maxD - minD));
  const scored = options.map((o) => {
    const crowdKey = o.crowd.status === "unavailable" ? "unavailable" : o.crowd.key;
    const score =
      SCORING.weights.duration * normD(o.durationMin) +
      SCORING.weights.crowd * SCORING.crowdScale[crowdKey] +
      SCORING.weights.transfers * (Math.min(o.transfers, 2) / 2) +
      SCORING.weights.walking * Math.min((o.walkFromM + o.walkToM) / 1000, 1);
    return { option: o, score: round(score, 4) };
  });
  const byScore = [...scored].sort((a, b) => a.score - b.score || a.option.durationMin - b.option.durationMin);
  const fastestRaw = [...scored].sort(
    (a, b) => a.option.durationMin - b.option.durationMin || a.option.transfers - b.option.transfers,
  )[0];
  const available = scored.filter((s) => s.option.crowd.status === "available");
  const pool = available.length > 0 ? available : scored;
  const leastRaw = [...pool].sort(
    (a, b) =>
      CROWD_LEVELS[a.option.crowd.key].rank - CROWD_LEVELS[b.option.crowd.key].rank ||
      (a.option.crowd.perBus ?? 0) - (b.option.crowd.perBus ?? 0) ||
      a.option.durationMin - b.option.durationMin,
  )[0];
  const bestRaw = byScore[0];

  const explainFastest = (s: { option: JourneyOption }) =>
    `Shortest door-to-door time at ${s.option.durationMin.toFixed(0)} min with ${s.option.transfers} transfer(s).`;
  const explainLeast = (s: { option: JourneyOption }) =>
    s.option.crowd.status === "available"
      ? `Predicted ${s.option.crowd.label.toLowerCase()} (about ${s.option.crowd.perBus?.toFixed(1)} estimated passengers per bus at the boarding hour).`
      : "No crowd prediction is available for this journey, so it is ranked on other factors.";
  const explainBest = (s: { option: JourneyOption; score: number }) =>
    `Lowest weighted score (${s.score.toFixed(2)}): ${s.option.durationMin.toFixed(0)} min, ${s.option.transfers} transfer(s), crowd ${s.option.crowd.status === "available" ? s.option.crowd.label : "unavailable"}.`;

  const toRanked = (s: { option: JourneyOption; score: number }, reason: string): RankedOption => ({
    option: s.option,
    score: s.score,
    reason,
  });
  const bestId = bestRaw.option.id;
  return {
    fastest: toRanked(fastestRaw, explainFastest(fastestRaw)),
    leastCrowded: toRanked(leastRaw, explainLeast(leastRaw)),
    bestOverall: toRanked(bestRaw, explainBest(bestRaw)),
    alternatives: byScore
      .filter((s) => s.option.id !== bestId)
      .slice(0, 8)
      .map((s) => toRanked(s, explainBest(s))),
  };
}

export function compareHighlights(options: JourneyOption[]): {
  fastestId: string | null;
  leastCrowdedId: string | null;
  bestOverallId: string | null;
  reasons: Record<string, string>;
} {
  const r = rankOptions(options);
  return {
    fastestId: r.fastest?.option.id ?? null,
    leastCrowdedId: r.leastCrowded?.option.id ?? null,
    bestOverallId: r.bestOverall?.option.id ?? null,
    reasons: {
      fastest: r.fastest?.reason ?? "",
      leastCrowded: r.leastCrowded?.reason ?? "",
      bestOverall: r.bestOverall?.reason ?? "",
    },
  };
}

export async function shapeGeometry(shapeId: string | null): Promise<[number, number][]> {
  if (!shapeId) return [];
  const r = await db
    .select({ points: busShapes.points })
    .from(busShapes)
    .where(eq(busShapes.shapeId, shapeId))
    .limit(1);
  return (r[0]?.points as [number, number][] | undefined) ?? [];
}
