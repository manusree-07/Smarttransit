import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { crowdModels, datasetImports } from "@/db/schema";

export const MSG_ETICKET_NOT_UPLOADED = "E-ticketing dataset not uploaded";
export const MSG_ETICKET_NOT_PROCESSED = "E-ticketing dataset uploaded but not processed yet";
export const MSG_MODEL_NOT_TRAINED = "Crowd prediction model not trained";

export type DatasetRow = typeof datasetImports.$inferSelect;

type ModelRow = typeof crowdModels.$inferSelect;

export function summarizeModelRow(row: ModelRow) {
  return {
    id: row.id,
    datasetId: row.datasetId,
    algorithm: row.algorithm,
    status: row.status,
    stage: row.stage,
    progress: row.progress,
    isActive: row.isActive,
    trainingRows: row.trainingRows,
    featureNames: row.featureNames,
    metrics: row.metrics,
    thresholds: row.thresholds,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt,
    trainedAt: row.trainedAt,
  };
}

export async function platformStatus() {
  const datasets = await db.select().from(datasetImports).orderBy(desc(datasetImports.id));
  const counts = await db.execute<{ routes: number; stops: number; trips: number; stop_times: number }>(
    sql`SELECT (SELECT COUNT(*)::int FROM bus_routes) AS routes,
               (SELECT COUNT(*)::int FROM bus_stops) AS stops,
               (SELECT COUNT(*)::int FROM bus_trips) AS trips,
               (SELECT COUNT(*)::int FROM bus_stop_times) AS stop_times`,
  );
  const c = counts.rows[0] ?? { routes: 0, stops: 0, trips: 0, stop_times: 0 };
  const gtfsActive = datasets.find((d) => d.kind === "gtfs" && d.isActive) ?? null;
  const passenger = datasets.filter((d) => d.kind === "eticket" || d.kind === "etm");
  const activePassenger = passenger.find((d) => d.isActive && d.status === "processed") ?? null;
  const latestModel = await db.select().from(crowdModels).orderBy(desc(crowdModels.id)).limit(1);
  const activeModel = await db
    .select()
    .from(crowdModels)
    .where(eq(crowdModels.isActive, true))
    .orderBy(desc(crowdModels.id))
    .limit(1);
  return {
    gtfs: {
      active: gtfsActive
        ? {
            id: gtfsActive.id,
            name: gtfsActive.datasetName,
            fileType: gtfsActive.fileType,
            processedAt: gtfsActive.processedAt,
            summary: gtfsActive.summary,
          }
        : null,
      counts: { routes: c.routes, stops: c.stops, trips: c.trips, stopTimes: c.stop_times },
    },
    passenger: {
      uploaded: passenger.length > 0,
      processed: activePassenger !== null,
      active: activePassenger
        ? {
            id: activePassenger.id,
            name: activePassenger.datasetName,
            kind: activePassenger.kind,
            recordCount: activePassenger.recordCount,
            processedAt: activePassenger.processedAt,
            summary: activePassenger.summary,
          }
        : null,
      eticketSlot: passenger.find((d) => d.kind === "eticket") ?? null,
      etmSlot: passenger.find((d) => d.kind === "etm") ?? null,
    },
    model: {
      active: activeModel[0] ? summarizeModelRow(activeModel[0]) : null,
      latest: latestModel[0] ? summarizeModelRow(latestModel[0]) : null,
    },
  };
}

export type PlatformStatus = Awaited<ReturnType<typeof platformStatus>>;

/** Human-readable reasons why crowd analytics are unavailable. */
export function unavailableMessages(status: PlatformStatus, modelReady: boolean): string[] {
  const out: string[] = [];
  if (!status.passenger.uploaded) out.push(MSG_ETICKET_NOT_UPLOADED);
  else if (!status.passenger.processed) out.push(MSG_ETICKET_NOT_PROCESSED);
  if (!modelReady) out.push(MSG_MODEL_NOT_TRAINED);
  return out;
}

/** Returns the requested processed passenger dataset, or the active one when no id is given. */
export async function resolvePassengerDataset(id: number | null): Promise<DatasetRow | null> {
  if (id !== null) {
    const rows = await db.select().from(datasetImports).where(eq(datasetImports.id, id)).limit(1);
    const row = rows[0];
    if (!row || (row.kind !== "eticket" && row.kind !== "etm") || row.status !== "processed") return null;
    return row;
  }
  const status = await platformStatus();
  if (!status.passenger.active) return null;
  const rows = await db.select().from(datasetImports).where(eq(datasetImports.id, status.passenger.active.id)).limit(1);
  return rows[0] ?? null;
}
