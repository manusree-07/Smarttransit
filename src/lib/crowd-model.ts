import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { crowdModels } from "@/db/schema";
import { CROWD_LEVELS, type CrowdKey } from "./crowd-levels";
import { MetricAcc, mulberry32, predictForest, trainForest, type Forest } from "./ml/forest";
import { expandDate, mondayIndex, round } from "./util";

export const FEATURE_NAMES = [
  "hour",
  "day_of_week",
  "is_weekend",
  "trips_in_hour",
  "trips_per_day",
  "route_stops",
  "route_train_mean",
  "route_hour_train_mean",
];

export const MODEL_PARAMS = {
  nTrees: 40,
  maxDepth: 9,
  minLeaf: 20,
  mtry: 3,
  bins: 32,
  seed: 20261031,
  maxTrainRows: 60000,
};

export const ALGORITHM = "Random Forest regression on residuals over the route-hour training mean (40 bagged histogram trees, depth 9)";

export type RouteMeta = {
  mean: number;
  stops: number;
  tripsDay: number;
  tripsHour: number[];
  hourMean: (number | null)[];
};

export type Thresholds = { p50: number; p75: number; p90: number; n: number };

export type ModelPayload = {
  forest: Forest;
  routeMeta: Record<string, RouteMeta>;
  globalMean: number;
  networkHourMean: number[];
  thresholds: Thresholds;
};

export type LoadedModel = ModelPayload & {
  id: number;
  datasetId: number;
  trainedAt: string | null;
  metrics: unknown;
  trainingRows: number;
};

declare global {
  // eslint-disable-next-line no-var
  var __smartTransitModelCache: { id: number; model: LoadedModel } | undefined;
}

export type RoutePrediction =
  | {
      available: true;
      routeId: string;
      hour: number;
      predictedPassengers: number;
      tripsInHour: number;
      perBus: number;
      category: Exclude<CrowdKey, "unavailable">;
    }
  | { available: false; routeId: string; hour: number; reason: string; tripsInHour: number };

/** Loads the active trained model (cached per model id). Returns null when none is trained. */
export async function getActiveModel(): Promise<LoadedModel | null> {
  const idRows = await db
    .select({ id: crowdModels.id })
    .from(crowdModels)
    .where(and(eq(crowdModels.isActive, true), eq(crowdModels.status, "ready")))
    .orderBy(desc(crowdModels.id))
    .limit(1);
  if (!idRows[0]) return null;
  const id = idRows[0].id;
  const cached = globalThis.__smartTransitModelCache;
  if (cached && cached.id === id) return cached.model;
  const rows = await db.select().from(crowdModels).where(eq(crowdModels.id, id)).limit(1);
  const row = rows[0];
  if (!row || !row.model) return null;
  const payload = row.model as unknown as ModelPayload;
  const loaded: LoadedModel = {
    ...payload,
    id,
    datasetId: row.datasetId,
    trainedAt: row.trainedAt ? row.trainedAt.toISOString() : null,
    metrics: row.metrics,
    trainingRows: row.trainingRows,
  };
  globalThis.__smartTransitModelCache = { id, model: loaded };
  return loaded;
}

export function categorize(perBus: number, t: Thresholds): Exclude<CrowdKey, "unavailable"> {
  if (perBus <= t.p50) return "low";
  if (perBus <= t.p75) return "medium";
  if (perBus <= t.p90) return "high";
  return "very_high";
}

/** Predicted passengers for a route in an hour, and the per-bus estimate used for the crowd category. */
export function predictRouteHour(model: LoadedModel, routeId: string, hour: number, dow: number): RoutePrediction {
  const meta = model.routeMeta[routeId];
  if (!meta) {
    return {
      available: false,
      routeId,
      hour,
      reason: "No e-ticketing records are mapped to this route in the trained dataset.",
      tripsInHour: 0,
    };
  }
  const tripsInHour = meta.tripsHour[hour] ?? 0;
  if (tripsInHour <= 0) {
    return { available: false, routeId, hour, reason: "No scheduled bus departs this route in this hour.", tripsInHour: 0 };
  }
  const base = meta.hourMean[hour] ?? meta.mean;
  const x = [hour, dow, dow >= 5 ? 1 : 0, tripsInHour, meta.tripsDay, meta.stops, meta.mean, base];
  const predicted = Math.max(0, base + predictForest(model.forest, x));
  const perBus = predicted / tripsInHour;
  return {
    available: true,
    routeId,
    hour,
    predictedPassengers: round(predicted, 1),
    tripsInHour,
    perBus: round(perBus, 2),
    category: categorize(perBus, model.thresholds),
  };
}

type Progress = (stage: string, pct: number) => Promise<void>;

/**
 * Trains the crowd model on a processed passenger dataset.
 * Target: passengers boarding each mapped route on each service day and hour (zero-filled for
 * hours with scheduled departures). Time-aware split: first 70% of days train, next ~15%
 * validation, final days test. Baselines: route x hour training mean and network hour mean.
 */
export async function trainCrowdModel(
  modelId: number,
  datasetId: number,
  progress: Progress,
): Promise<{ trainingRows: number; metrics: Record<string, unknown>; thresholds: Thresholds }> {
  await progress("Aggregating passenger records by route, day and hour", 5);
  const agg = await db.execute<{ route_id: string; service_date: string; hour: number; pax: string }>(
    sql`SELECT route_id, service_date, hour, SUM(passengers)::bigint AS pax
        FROM eticket_records WHERE dataset_id = ${datasetId}
        GROUP BY route_id, service_date, hour`,
  );
  if (agg.rows.length === 0) throw new Error("The selected passenger dataset has no mapped records to train on.");
  const paxMap = new Map<string, number>();
  const withData = new Set<string>();
  const dateSet = new Set<string>();
  for (const r of agg.rows) {
    paxMap.set(`${r.route_id}|${r.service_date}|${r.hour}`, Number(r.pax));
    withData.add(r.route_id);
    dateSet.add(r.service_date);
  }
  const dates = [...dateSet].sort();
  if (dates.length < 5) {
    throw new Error(`At least 5 service days are needed for a time-aware split (found ${dates.length}).`);
  }

  await progress("Loading timetable structure from GTFS", 12);
  const sched = await db.execute<{ route_id: string; h: number; n: number }>(
    sql`SELECT route_id, ((first_dep / 3600) % 24)::int AS h, COUNT(*)::int AS n
        FROM bus_trips WHERE first_dep IS NOT NULL GROUP BY route_id, h`,
  );
  const info = await db.execute<{ route_id: string; stops: number; trips: number }>(
    sql`SELECT route_id, COALESCE(MAX(stop_count), 0)::int AS stops, COUNT(*)::int AS trips
        FROM bus_trips GROUP BY route_id`,
  );
  const tripsHour = new Map<string, number[]>();
  for (const r of sched.rows) {
    let a = tripsHour.get(r.route_id);
    if (!a) {
      a = new Array<number>(24).fill(0);
      tripsHour.set(r.route_id, a);
    }
    a[r.h] += r.n;
  }
  const routeInfo = new Map<string, { stops: number; trips: number }>();
  for (const r of info.rows) routeInfo.set(r.route_id, { stops: r.stops, trips: r.trips });
  const routes = [...withData].filter((r) => tripsHour.has(r)).sort();
  if (routes.length === 0) throw new Error("No mapped route has scheduled trips in the GTFS timetable.");

  const nd = dates.length;
  const trainEnd = Math.max(1, Math.floor(nd * 0.7));
  const valEnd = Math.min(nd - 1, trainEnd + Math.max(1, Math.round(nd * 0.15)));
  const splitIdx = new Map<string, number>();
  const dowOf = new Map<string, number>();
  dates.forEach((d, i) => {
    splitIdx.set(d, i < trainEnd ? 0 : i < valEnd ? 1 : 2);
    dowOf.set(d, mondayIndex(expandDate(d)));
  });

  // Pass 1: statistics from the training period only
  await progress("Computing training-period statistics", 20);
  const rSum = new Map<string, number>();
  const rCnt = new Map<string, number>();
  const rhSum = new Map<string, number[]>();
  const rhCnt = new Map<string, number[]>();
  const hSum = new Array<number>(24).fill(0);
  const hCnt = new Array<number>(24).fill(0);
  const perBus: number[] = [];
  let gSum = 0;
  let gCnt = 0;
  let trainRows = 0;
  for (const route of routes) {
    const th = tripsHour.get(route) as number[];
    for (const date of dates) {
      if (splitIdx.get(date) !== 0) continue;
      for (let h = 0; h < 24; h++) {
        if (th[h] <= 0) continue;
        const y = paxMap.get(`${route}|${date}|${h}`) ?? 0;
        trainRows++;
        gSum += y;
        gCnt++;
        hSum[h] += y;
        hCnt[h]++;
        rSum.set(route, (rSum.get(route) ?? 0) + y);
        rCnt.set(route, (rCnt.get(route) ?? 0) + 1);
        let a = rhSum.get(route);
        let c = rhCnt.get(route);
        if (!a || !c) {
          a = new Array<number>(24).fill(0);
          c = new Array<number>(24).fill(0);
          rhSum.set(route, a);
          rhCnt.set(route, c);
        }
        a[h] += y;
        c[h]++;
        if (y > 0) perBus.push(y / th[h]);
      }
    }
  }
  if (trainRows === 0 || gCnt === 0) throw new Error("No training rows were produced; check the dataset date range.");
  const globalMean = gSum / gCnt;
  const networkHourMean = hSum.map((s, h) => (hCnt[h] > 0 ? s / hCnt[h] : globalMean));
  const routeMean = (r: string): number => {
    const c = rCnt.get(r);
    const s = rSum.get(r);
    return c && s !== undefined ? s / c : globalMean;
  };
  const routeHourMean = (r: string, h: number): number | null => {
    const c = rhCnt.get(r);
    const s = rhSum.get(r);
    if (!c || !s || !c[h]) return null;
    return s[h] / c[h];
  };
  perBus.sort((a, b) => a - b);
  const q = (p: number) => perBus[Math.min(perBus.length - 1, Math.floor(p * (perBus.length - 1)))];
  const thresholds: Thresholds = {
    p50: round(q(0.5), 3),
    p75: round(q(0.75), 3),
    p90: round(q(0.9), 3),
    n: perBus.length,
  };

  // Pass 2: sample training rows
  await progress("Building training features", 35);
  const keep = Math.min(1, MODEL_PARAMS.maxTrainRows / trainRows);
  const rnd = mulberry32(MODEL_PARAMS.seed);
  const xs: number[] = [];
  const ys: number[] = [];
  const P = FEATURE_NAMES.length;
  for (const route of routes) {
    const th = tripsHour.get(route) as number[];
    const ri = routeInfo.get(route) ?? { stops: 0, trips: 0 };
    const rm = routeMean(route);
    for (const date of dates) {
      if (splitIdx.get(date) !== 0) continue;
      const dw = dowOf.get(date) as number;
      for (let h = 0; h < 24; h++) {
        if (th[h] <= 0) continue;
        if (rnd() > keep) continue;
        const y = paxMap.get(`${route}|${date}|${h}`) ?? 0;
        const hm = routeHourMean(route, h);
        const base = hm ?? rm;
        xs.push(h, dw, dw >= 5 ? 1 : 0, th[h], ri.trips, ri.stops, rm, base);
        ys.push(y - base);
      }
    }
  }
  const n = ys.length;
  await progress(`Training Random Forest on ${n.toLocaleString()} sampled rows`, 45);
  const forest = trainForest(Float64Array.from(xs), Float64Array.from(ys), n, P, MODEL_PARAMS);

  // Pass 3: evaluation on validation and test periods (out-of-time)
  await progress("Evaluating on validation and test periods", 75);
  const accV = { model: new MetricAcc(), rh: new MetricAcc(), net: new MetricAcc() };
  const accT = { model: new MetricAcc(), rh: new MetricAcc(), net: new MetricAcc() };
  for (const route of routes) {
    const th = tripsHour.get(route) as number[];
    const ri = routeInfo.get(route) ?? { stops: 0, trips: 0 };
    const rm = routeMean(route);
    for (const date of dates) {
      const sp = splitIdx.get(date) as number;
      if (sp === 0) continue;
      const acc = sp === 1 ? accV : accT;
      const dw = dowOf.get(date) as number;
      for (let h = 0; h < 24; h++) {
        if (th[h] <= 0) continue;
        const y = paxMap.get(`${route}|${date}|${h}`) ?? 0;
        const hm = routeHourMean(route, h);
        const base = hm ?? rm;
        const pred = Math.max(0, base + predictForest(forest, [h, dw, dw >= 5 ? 1 : 0, th[h], ri.trips, ri.stops, rm, base]));
        acc.model.add(y, pred);
        acc.rh.add(y, hm ?? rm);
        acc.net.add(y, networkHourMean[h]);
      }
    }
  }

  const metrics: Record<string, unknown> = {
    target:
      "Passengers boarding each mapped route on each service day and hour (sum of e-ticketing records; zero-filled for scheduled hours)",
    features: FEATURE_NAMES,
    split: {
      totalDays: nd,
      trainDays: trainEnd,
      validationDays: valEnd - trainEnd,
      testDays: nd - valEnd,
      trainDateRange: [dates[0], dates[trainEnd - 1]],
      validationDateRange: [dates[trainEnd], dates[valEnd - 1]],
      testDateRange: [dates[valEnd], dates[nd - 1]],
      trainGridRows: trainRows,
      sampledTrainRows: n,
      routes: routes.length,
    },
    validation: {
      model: accV.model.result(),
      baseline_route_hour_mean: accV.rh.result(),
      baseline_network_hour_mean: accV.net.result(),
    },
    test: {
      model: accT.model.result(),
      baseline_route_hour_mean: accT.rh.result(),
      baseline_network_hour_mean: accT.net.result(),
    },
    params: MODEL_PARAMS,
    thresholdBasis:
      "Passengers per scheduled bus (route, departure hour) over training route-hours with recorded demand. Route-hours with zero recorded demand are Low by definition.",
    residualNote: "The forest predicts the residual over the route-hour training mean; predictions add that baseline back.",
  };

  await progress("Packaging model", 90);
  const routeMeta: Record<string, RouteMeta> = {};
  for (const route of routes) {
    const ri = routeInfo.get(route) ?? { stops: 0, trips: 0 };
    routeMeta[route] = {
      mean: round(routeMean(route), 4),
      stops: ri.stops,
      tripsDay: ri.trips,
      tripsHour: tripsHour.get(route) as number[],
      hourMean: Array.from({ length: 24 }, (_, h) => {
        const v = routeHourMean(route, h);
        return v === null ? null : round(v, 4);
      }),
    };
  }
  const payload: ModelPayload = {
    forest,
    routeMeta,
    globalMean: round(globalMean, 4),
    networkHourMean: networkHourMean.map((v) => round(v, 4)),
    thresholds,
  };

  await progress("Saving model", 96);
  await db
    .update(crowdModels)
    .set({
      status: "ready",
      stage: "Ready",
      progress: 100,
      isActive: true,
      trainingRows: n,
      featureNames: FEATURE_NAMES,
      metrics,
      thresholds,
      model: payload as unknown as Record<string, unknown>,
      trainedAt: new Date(),
      errorMessage: null,
    })
    .where(eq(crowdModels.id, modelId));
  await db
    .update(crowdModels)
    .set({ isActive: false })
    .where(and(ne(crowdModels.id, modelId), eq(crowdModels.isActive, true)));
  globalThis.__smartTransitModelCache = undefined;
  return { trainingRows: n, metrics, thresholds };
}

export function categoryLabel(key: CrowdKey): string {
  return CROWD_LEVELS[key].label;
}
