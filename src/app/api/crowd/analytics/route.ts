import { getActiveModel, predictRouteHour } from "@/lib/crowd-model";
import { ok } from "@/lib/http";
import { platformStatus, summarizeModelRow } from "@/lib/status";
import { db } from "@/db";
import { crowdModels } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getSystemStatus } from "@/lib/system-status";

export const dynamic = "force-dynamic";

export async function GET() {
  const status = await platformStatus();
  const system = await getSystemStatus();
  const model = system.model.state === "ready" ? await getActiveModel() : null;
  let modelInfo: Record<string, unknown> = { ready: false, state: system.model.state, reason: system.model.reason };
  if (model && status.model.active) {
    const rows = await db.select().from(crowdModels).where(eq(crowdModels.id, model.id)).limit(1);
    modelInfo = { ...(rows[0] ? summarizeModelRow(rows[0]) : {}), ready: true, state: "ready" };
  }

  if (!status.passenger.processed || !status.passenger.active) {
    return ok({
      available: false,
      messages: system.messages,
      gtfs: status.gtfs,
      passenger: { uploaded: status.passenger.uploaded, processed: status.passenger.processed },
      model: modelInfo,
    });
  }

  const active = status.passenger.active;
  const summary = (active.summary ?? {}) as Record<string, unknown>;
  let distribution: Record<string, number> | null = null;
  let routesScored = 0;
  if (model) {
    const counts: Record<string, number> = { low: 0, medium: 0, high: 0, very_high: 0 };
    for (const route of Object.keys(model.routeMeta)) {
      for (let h = 0; h < 24; h++) {
        const p = predictRouteHour(model, route, h, 0);
        if (p.available) counts[p.category]++;
      }
      routesScored++;
    }
    distribution = counts;
  }
  return ok({
    available: true,
    dataset: {
      id: active.id,
      name: active.name,
      kind: active.kind,
      recordCount: active.recordCount,
      processedAt: active.processedAt,
      totals: {
        totalRows: summary.totalRows ?? 0,
        validRows: summary.validRows ?? 0,
        invalidRows: summary.invalidRows ?? 0,
        duplicateRows: summary.duplicateRows ?? 0,
        mappedRows: summary.mappedRows ?? 0,
        unmappedRows: summary.unmappedRows ?? 0,
        mappedRoutes: summary.mappedRoutes ?? 0,
        routesInData: summary.routesInData ?? 0,
        passengersTotal: summary.passengersTotal ?? 0,
        passengersMapped: summary.passengersMapped ?? 0,
        dateRange: summary.dateRange ?? null,
        missingValues: summary.missingValues ?? {},
        invalidReasons: summary.invalidReasons ?? {},
        unmappedReasons: summary.unmappedReasons ?? {},
        unmappedRoutes: summary.unmappedRoutes ?? [],
        acShare: summary.acShare ?? null,
      },
    },
    gtfs: status.gtfs,
    model: modelInfo,
    distribution,
    routesScored,
    distributionNote:
      "Route-hour combinations in each crowd category across every route with mapped records and every hour with scheduled departures.",
    messages: system.messages,
  });
}
