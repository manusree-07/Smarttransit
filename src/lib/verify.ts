import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { datasetImports } from "@/db/schema";
import { getActiveModel, predictRouteHour } from "./crowd-model";
import { MetricAcc } from "./ml/forest";
import { expandDate, mondayIndex } from "./util";

/**
 * Independent verification of what the dashboards display. Re-reads stored files, recounts
 * database tables and re-runs the stored model on the test period from raw records.
 */
export async function runVerification() {
  const out: Record<string, unknown> = { checkedAt: new Date().toISOString() };
  const datasets = await db.select().from(datasetImports);

  // Files: confirm stored files exist and hashes match what was recorded at upload
  out.files = await Promise.all(
    datasets.map(async (d) => {
      try {
        const buf = await readFile(d.storedPath ?? "");
        const sha = createHash("sha256").update(buf).digest("hex");
        return { id: d.id, kind: d.kind, file: d.originalFilename, sourceUrl: d.sourceUrl, bytes: buf.length, sha256: sha, sha256MatchesRecord: sha === d.sha256 };
      } catch {
        return { id: d.id, kind: d.kind, file: d.originalFilename, missing: true };
      }
    }),
  );

  // GTFS integrity
  const g = (
    await db.execute<Record<string, number>>(sql`SELECT
      (SELECT COUNT(*)::int FROM bus_routes) routes,
      (SELECT COUNT(DISTINCT route_id)::int FROM bus_routes) distinct_route_ids,
      (SELECT COUNT(*)::int FROM bus_stops) stops,
      (SELECT COUNT(*)::int FROM bus_trips) trips,
      (SELECT COUNT(*)::int FROM bus_stop_times) stop_times,
      (SELECT COUNT(*)::int FROM bus_shapes) shapes,
      (SELECT COUNT(*)::int FROM bus_trips t LEFT JOIN bus_routes r USING (route_id) WHERE r.route_id IS NULL) trips_unknown_route,
      (SELECT COUNT(*)::int FROM bus_stop_times st LEFT JOIN bus_trips t USING (trip_id) WHERE t.trip_id IS NULL) stop_times_unknown_trip,
      (SELECT COUNT(*)::int FROM bus_stop_times st LEFT JOIN bus_stops s USING (stop_id) WHERE s.stop_id IS NULL) stop_times_unknown_stop,
      (SELECT COUNT(*)::int FROM bus_trips WHERE stop_count IS NULL OR stop_count < 2) trips_without_two_stops,
      (SELECT COUNT(*)::int FROM bus_routes WHERE route_type <> 3) non_bus_routes,
      (SELECT COUNT(*)::int FROM bus_stops WHERE lat NOT BETWEEN 27.5 AND 29.5 OR lon NOT BETWEEN 76.5 AND 78) stops_outside_ncr`)
  ).rows[0];
  const gtfsImports = datasets.filter((d) => d.kind === "gtfs" && d.status === "processed");
  out.gtfs = { ...g, processedGtfsImports: gtfsImports.length, activeGtfsImports: gtfsImports.filter((d) => d.isActive).length };

  // E-ticketing records
  const active = datasets.find((d) => (d.kind === "eticket" || d.kind === "etm") && d.isActive && d.status === "processed");
  if (active) {
    const e = (
      await db.execute<Record<string, string | number>>(sql`SELECT COUNT(*)::int records, COUNT(DISTINCT service_date)::int dates,
        MIN(service_date) min_date, MAX(service_date) max_date, COUNT(DISTINCT route_id)::int routes, SUM(passengers)::bigint passengers,
        (SELECT COUNT(*)::int FROM eticket_records x LEFT JOIN bus_routes r ON r.route_id = x.route_id WHERE x.dataset_id = ${active.id} AND r.route_id IS NULL) unknown_route,
        (SELECT COUNT(*)::int FROM eticket_records x LEFT JOIN bus_stops s ON s.stop_id = x.board_stop_id WHERE x.dataset_id = ${active.id} AND s.stop_id IS NULL) unknown_board_stop,
        (SELECT COUNT(*)::int FROM eticket_records x WHERE x.dataset_id = ${active.id} AND x.alight_seq <= x.board_seq) bad_order
        FROM eticket_records WHERE dataset_id = ${active.id}`)
    ).rows[0];
    const s = (active.summary ?? {}) as Record<string, unknown>;
    out.eticket = {
      datasetId: active.id,
      name: active.datasetName,
      sourceUrl: active.sourceUrl,
      columns: s.columns ?? null,
      fileRows: s.totalRows ?? null,
      validRows: s.validRows ?? null,
      invalidRows: s.invalidRows ?? null,
      duplicateRows: s.duplicateRows ?? null,
      summaryMappedRows: s.mappedRows ?? null,
      dbRecords: Number(e.records),
      dbMatchesSummary: Number(e.records) === Number(s.mappedRows),
      dates: Number(e.dates),
      dateRange: [e.min_date, e.max_date],
      routes: Number(e.routes),
      passengers: Number(e.passengers),
      recordsWithUnknownRoute: Number(e.unknown_route),
      recordsWithUnknownStop: Number(e.unknown_board_stop),
      recordsWithBadStopOrder: Number(e.bad_order),
    };
  } else out.eticket = null;

  // Model: re-run the stored model on the test period from raw records
  const model = await getActiveModel();
  if (!model) {
    out.model = { available: false, reason: "No active trained model" };
    return out;
  }
  const m = (model.metrics ?? {}) as { split?: { testDateRange?: string[]; trainDateRange?: string[]; trainGridRows?: number; totalDays?: number }; test?: { model?: { mae: number; r2: number; rows: number } } };
  const [from, to] = m.split?.testDateRange ?? [];
  const [trFrom, trTo] = m.split?.trainDateRange ?? [];
  const agg = await db.execute<{ route_id: string; service_date: string; hour: number; pax: string }>(
    sql`SELECT route_id, service_date, hour, SUM(passengers)::bigint pax FROM eticket_records
        WHERE dataset_id = ${model.datasetId} AND service_date BETWEEN ${from} AND ${to} GROUP BY 1,2,3`,
  );
  const y = new Map(agg.rows.map((r) => [`${r.route_id}|${r.service_date}|${r.hour}`, Number(r.pax)]));
  const dates = (await db.execute<{ d: string }>(sql`SELECT DISTINCT service_date d FROM eticket_records WHERE dataset_id = ${model.datasetId} ORDER BY 1`)).rows.map((r) => r.d);
  const testDates = dates.filter((d) => d >= from && d <= to);
  const trainDates = dates.filter((d) => d >= trFrom && d <= trTo);
  const acc = new MetricAcc();
  let gridTrain = 0;
  for (const [routeId, meta] of Object.entries(model.routeMeta)) {
    const sched = meta.tripsHour.filter((n) => n > 0).length;
    gridTrain += sched * trainDates.length;
    for (const d of testDates) {
      const dow = mondayIndex(expandDate(d));
      for (let h = 0; h < 24; h++) {
        if (meta.tripsHour[h] <= 0) continue;
        const p = predictRouteHour(model, routeId, h, dow);
        acc.add(y.get(`${routeId}|${d}|${h}`) ?? 0, p.available ? p.predictedPassengers : 0);
      }
    }
  }
  const re = acc.result();
  const stored = m.test?.model;
  out.model = {
    available: true,
    modelId: model.id,
    trainedOnDatasetId: model.datasetId,
    trainedOnActiveDataset: active?.id === model.datasetId,
    storedTrainingRows: model.trainingRows,
    storedServiceDays: m.split?.totalDays ?? null,
    actualServiceDaysInRecords: dates.length,
    storedTrainGridRows: m.split?.trainGridRows ?? null,
    recomputedTrainGridRows: gridTrain,
    stored: stored ?? null,
    recomputedTest: re,
    // Predictions served by the API are rounded to 0.1, so tiny differences are expected.
    metricsReproduced: stored ? Math.abs((re.mae ?? 0) - stored.mae) < 0.02 && Math.abs((re.r2 ?? 0) - stored.r2) < 0.01 && re.rows === stored.rows : false,
  };
  return out;
}

export async function datasetExists(id: number) {
  return (await db.select({ id: datasetImports.id }).from(datasetImports).where(eq(datasetImports.id, id))).length > 0;
}
