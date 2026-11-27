import { endpointParam, fail, intParam, ok } from "@/lib/http";
import { compareHighlights, expandEndpoint, rankOptions, searchJourneys } from "@/lib/journey";
import { getSystemStatus } from "@/lib/system-status";
import { istNow, isValidDate, isValidTime } from "@/lib/util";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const now = istNow();
  const fromP = endpointParam(url.searchParams.get("from"));
  const toP = endpointParam(url.searchParams.get("to"));
  if (!fromP) return fail("Choose a valid origin: a bus stop from the list or a location on the map.", 400, { field: "from" });
  if (!toP) return fail("Choose a valid destination: a bus stop from the list or a location on the map.", 400, { field: "to" });

  const date = url.searchParams.get("date") ?? now.date;
  const time = url.searchParams.get("time") ?? now.time;
  if (!isValidDate(date)) return fail("Travel date must be in YYYY-MM-DD format.", 400, { field: "date" });
  if (!isValidTime(time)) return fail("Departure time must be in 24-hour HH:MM format.", 400, { field: "time" });
  if (date < now.date) return fail("The travel date cannot be in the past.", 400, { field: "date" });
  const windowMin = intParam(url.searchParams.get("window"), 180, 30, 1440);

  const origin = await expandEndpoint({ ...fromP, label: url.searchParams.get("fromLabel") });
  if ("error" in origin) return fail(origin.error, 404, { field: "from" });
  const destination = await expandEndpoint({ ...toP, label: url.searchParams.get("toLabel") });
  if ("error" in destination) return fail(destination.error, 404, { field: "to" });

  const originIds = new Set(origin.stops.map((s) => s.id));
  if (destination.stops.some((s) => originIds.has(s.id))) {
    return fail("Origin and destination resolve to the same bus stops. Choose two different places.", 400);
  }

  const result = await searchJourneys({ origin, destination, date, time, windowMin });
  const system = await getSystemStatus();
  return ok({
    query: { date, time, windowMin, from: fromP, to: toP },
    origin,
    destination,
    ...result,
    highlights: compareHighlights(result.options),
    crowdModel:
      system.model.state === "ready"
        ? { available: true, state: "ready", id: system.model.activeId, trainedAt: system.model.trainedAt }
        : { available: false, state: system.model.state, reason: system.model.reason },
    rankingSummary: {
      fastest: rankOptions(result.options).fastest?.option.id ?? null,
    },
  });
}
