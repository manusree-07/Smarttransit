import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { busRoutes } from "@/db/schema";
import { fail, intParam, ok } from "@/lib/http";
import { getActiveModel, predictRouteHour, type RoutePrediction } from "@/lib/crowd-model";
import { CROWD_LEVELS, isPeakHour, PEAK_LABEL } from "@/lib/crowd-levels";
import { getSystemStatus } from "@/lib/system-status";
import { istNow, isValidDate, isValidTime, mondayIndex, timeToSeconds } from "@/lib/util";

export const dynamic = "force-dynamic";

const NOTE =
  "Estimated demand from e-ticketing records (ticket sales). This is not measured onboard occupancy. Categories use the thresholds stored with the trained model.";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const now = istNow();
  const date = url.searchParams.get("date") ?? now.date;
  const time = url.searchParams.get("time") ?? now.time;
  if (!isValidDate(date)) return fail("Date must be YYYY-MM-DD.", 400, { field: "date" });
  if (!isValidTime(time)) return fail("Time must be HH:MM (24-hour).", 400, { field: "time" });
  const hour = Math.floor(timeToSeconds(time) / 3600) % 24;
  const dow = mondayIndex(date);
  const mode = url.searchParams.get("mode") ?? "route";

  const model = await getActiveModel();
  const system = await getSystemStatus();
  if (!model || system.model.state !== "ready") {
    return ok({
      available: false,
      modelState: system.model.state,
      messages: system.messages,
      date,
      time,
      hour,
      peak: isPeakHour(hour),
      model: null,
    });
  }

  if (mode === "ranking") {
    const limit = intParam(url.searchParams.get("limit"), 15, 1, 100);
    const preds = Object.keys(model.routeMeta)
      .map((r) => predictRouteHour(model, r, hour, dow))
      .filter((p): p is Extract<RoutePrediction, { available: true }> => p.available)
      .sort((a, b) => b.perBus - a.perBus || b.predictedPassengers - a.predictedPassengers)
      .slice(0, limit);
    const names = await db.select().from(busRoutes).where(inArray(busRoutes.routeId, preds.map((p) => p.routeId).concat(["__none__"])));
    const nameById = new Map(names.map((r) => [r.routeId, r] as const));
    return ok({
      available: true,
      mode,
      date,
      time,
      hour,
      peak: isPeakHour(hour),
      peakPeriods: PEAK_LABEL,
      ranking: preds.map((p, i) => ({
        rank: i + 1,
        routeId: p.routeId,
        routeName: nameById.get(p.routeId)?.shortName ?? p.routeId,
        description: nameById.get(p.routeId)?.description ?? nameById.get(p.routeId)?.longName ?? null,
        predictedPassengers: p.predictedPassengers,
        tripsInHour: p.tripsInHour,
        perBus: p.perBus,
        category: p.category,
        categoryLabel: CROWD_LEVELS[p.category].label,
      })),
      thresholds: model.thresholds,
      note: NOTE,
    });
  }

  const routeId = url.searchParams.get("routeId");
  if (!routeId) return fail("routeId is required (or use mode=ranking).", 400, { field: "routeId" });
  const [route] = await db.select().from(busRoutes).where(inArray(busRoutes.routeId, [routeId])).limit(1);
  if (!route) return fail("Route not found in the GTFS bus timetable.", 404);

  const hourly = Array.from({ length: 24 }, (_, h) => {
    const p = predictRouteHour(model, routeId, h, dow);
    if (p.available) {
      return {
        hour: h,
        peak: isPeakHour(h),
        available: true,
        predictedPassengers: p.predictedPassengers,
        tripsInHour: p.tripsInHour,
        perBus: p.perBus,
        category: p.category,
        categoryLabel: CROWD_LEVELS[p.category].label,
        reason: null as string | null,
      };
    }
    return {
      hour: h,
      peak: isPeakHour(h),
      available: false,
      predictedPassengers: null as number | null,
      tripsInHour: p.tripsInHour,
      perBus: null as number | null,
      category: "unavailable" as const,
      categoryLabel: CROWD_LEVELS.unavailable.label,
      reason: p.reason,
    };
  });
  const selected = hourly[hour];
  return ok({
    available: selected.available,
    route,
    date,
    time,
    hour,
    dow,
    selected,
    hourly,
    thresholds: model.thresholds,
    model: { id: model.id, trainedAt: model.trainedAt, trainingRows: model.trainingRows },
    note: NOTE,
  });
}
