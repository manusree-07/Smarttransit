import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { crowdModels, datasetImports } from "@/db/schema";
import { getActiveModel, predictRouteHour } from "./crowd-model";

/**
 * Single source of truth for dataset and model status. Every page reads this through
 * GET /api/status. The model is "ready" only if an active trained row exists, its stored
 * payload loads, its training dataset is still processed, and a real prediction succeeds.
 */
export type DatasetState = "not_uploaded" | "uploaded" | "validating" | "validated" | "validation_failed" | "processing" | "processed" | "processing_failed";
export type ModelState = "ready" | "not_trained" | "training" | "failed";

type Row = typeof datasetImports.$inferSelect;

function slot(rows: Row[], kind: string) {
  const list = rows.filter((r) => r.kind === kind);
  const active = list.find((r) => r.isActive && r.status === "processed") ?? null;
  const latest = list[0] ?? null;
  const shown = active ?? latest;
  const s = (shown?.summary ?? null) as Record<string, unknown> | null;
  return {
    state: (shown?.status ?? "not_uploaded") as DatasetState,
    datasetId: shown?.id ?? null,
    name: shown?.datasetName ?? null,
    fileName: shown?.originalFilename ?? null,
    sourceUrl: shown?.sourceUrl ?? null,
    sha256: shown?.sha256 ?? null,
    isActive: shown?.isActive ?? false,
    stage: shown?.stage ?? null,
    progress: shown?.progress ?? 0,
    error: shown?.errorMessage ?? null,
    processedAt: shown?.processedAt ?? null,
    totalRows: s ? Number(s.totalRows ?? 0) : null,
    validRows: s ? Number(s.validRows ?? 0) : null,
    mappedRows: s ? Number(s.mappedRows ?? 0) : null,
    count: list.length,
  };
}

export async function getSystemStatus() {
  const rows = await db.select().from(datasetImports).orderBy(desc(datasetImports.id));
  const c = (
    await db.execute<{ routes: number; stops: number; trips: number; stop_times: number; shapes: number }>(
      sql`SELECT (SELECT COUNT(*)::int FROM bus_routes) routes, (SELECT COUNT(*)::int FROM bus_stops) stops,
                 (SELECT COUNT(*)::int FROM bus_trips) trips, (SELECT COUNT(*)::int FROM bus_stop_times) stop_times,
                 (SELECT COUNT(*)::int FROM bus_shapes) shapes`,
    )
  ).rows[0];
  const gtfs = { ...slot(rows, "gtfs"), counts: { routes: c.routes, stops: c.stops, trips: c.trips, stopTimes: c.stop_times, shapes: c.shapes } };
  const eticket = slot(rows, "eticket");
  const etm = slot(rows, "etm");

  const [latest] = await db.select({
    id: crowdModels.id, status: crowdModels.status, stage: crowdModels.stage, progress: crowdModels.progress,
    errorMessage: crowdModels.errorMessage, datasetId: crowdModels.datasetId,
  }).from(crowdModels).orderBy(desc(crowdModels.id)).limit(1);
  const [activeRow] = await db.select({
    id: crowdModels.id, datasetId: crowdModels.datasetId, trainingRows: crowdModels.trainingRows,
    trainedAt: crowdModels.trainedAt, metrics: crowdModels.metrics, thresholds: crowdModels.thresholds, algorithm: crowdModels.algorithm,
  }).from(crowdModels).where(eq(crowdModels.isActive, true)).orderBy(desc(crowdModels.id)).limit(1);

  let state: ModelState = "not_trained";
  let reason: string | null = "Crowd prediction model not trained";
  let probe: { ok: boolean; routeId: string | null; hour: number | null; predictedPassengers: number | null } = { ok: false, routeId: null, hour: null, predictedPassengers: null };

  if (latest?.status === "training") {
    state = "training";
    reason = `Training: ${latest.stage ?? ""} (${latest.progress}%)`;
  } else if (activeRow) {
    const trainDs = rows.find((r) => r.id === activeRow.datasetId);
    const model = await getActiveModel().catch(() => null);
    if (!trainDs || trainDs.status !== "processed") {
      reason = "The dataset this model was trained on is no longer processed. Retrain the model.";
    } else if (!model) {
      reason = "The stored model could not be loaded.";
    } else {
      // Real prediction probe: first route/hour with scheduled buses
      for (const [routeId, meta] of Object.entries(model.routeMeta)) {
        const h = meta.tripsHour.findIndex((n) => n > 0);
        if (h < 0) continue;
        const p = predictRouteHour(model, routeId, h, 0);
        probe = { ok: p.available && Number.isFinite(p.predictedPassengers), routeId, hour: h, predictedPassengers: p.available ? p.predictedPassengers : null };
        break;
      }
      if (probe.ok) {
        state = "ready";
        reason = null;
      } else reason = "The stored model failed a test prediction.";
    }
  } else if (latest?.status === "failed") {
    state = "failed";
    reason = latest.errorMessage ?? "Training failed";
  }
  if (state !== "ready" && state !== "training" && latest?.status === "failed" && !activeRow) {
    state = "failed";
    reason = latest.errorMessage ?? "Training failed";
  }

  const messages: string[] = [];
  if (eticket.state === "not_uploaded" && etm.state === "not_uploaded") messages.push("E-ticketing dataset not uploaded");
  else if (eticket.state !== "processed" && etm.state !== "processed") messages.push("E-ticketing dataset uploaded but not processed yet");
  if (state !== "ready" && reason) messages.push(reason);

  return {
    checkedAt: new Date().toISOString(),
    gtfs,
    eticket,
    etm,
    model: {
      state,
      reason,
      latestId: latest?.id ?? null,
      latestStage: latest?.stage ?? null,
      latestProgress: latest?.progress ?? 0,
      activeId: state === "ready" ? activeRow?.id ?? null : null,
      datasetId: activeRow?.datasetId ?? null,
      algorithm: activeRow?.algorithm ?? null,
      trainingRows: state === "ready" ? activeRow?.trainingRows ?? null : null,
      trainedAt: state === "ready" ? activeRow?.trainedAt ?? null : null,
      metrics: state === "ready" ? activeRow?.metrics ?? null : null,
      thresholds: state === "ready" ? activeRow?.thresholds ?? null : null,
      probe,
    },
    messages,
  };
}

export type SystemStatus = Awaited<ReturnType<typeof getSystemStatus>>;
