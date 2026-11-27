import { endpointParam, fail, intParam, ok } from "@/lib/http";
import { expandEndpoint, rankOptions, searchJourneys, SCORING } from "@/lib/journey";
import { getActiveModel } from "@/lib/crowd-model";
import { istNow, isValidDate, isValidTime } from "@/lib/util";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const now = istNow();
  const fromP = endpointParam(url.searchParams.get("from"));
  const toP = endpointParam(url.searchParams.get("to"));
  if (!fromP || !toP) return fail("Both from and to are required (stop:<id> or geo:<lat>,<lon>).", 400);
  const date = url.searchParams.get("date") ?? now.date;
  const time = url.searchParams.get("time") ?? now.time;
  if (!isValidDate(date)) return fail("Date must be YYYY-MM-DD.", 400);
  if (!isValidTime(time)) return fail("Time must be HH:MM.", 400);
  if (date < now.date) return fail("The travel date cannot be in the past.", 400);
  const windowMin = intParam(url.searchParams.get("window"), 180, 30, 1440);

  const origin = await expandEndpoint({ ...fromP, label: url.searchParams.get("fromLabel") });
  if ("error" in origin) return fail(origin.error, 404, { field: "from" });
  const destination = await expandEndpoint({ ...toP, label: url.searchParams.get("toLabel") });
  if ("error" in destination) return fail(destination.error, 404, { field: "to" });

  const result = await searchJourneys({ origin, destination, date, time, windowMin });
  const ranking = rankOptions(result.options);
  const model = await getActiveModel();
  return ok({
    query: { date, time, windowMin },
    origin,
    destination,
    totalOptions: result.options.length,
    directCount: result.directCount,
    connectingCount: result.connectingCount,
    message: result.message,
    crowdModelAvailable: model !== null,
    recommendations: {
      fastest: ranking.fastest,
      leastCrowded: ranking.leastCrowded,
      bestOverall: ranking.bestOverall,
      alternatives: ranking.alternatives,
    },
    scoring: {
      weights: SCORING.weights,
      note: SCORING.note,
      crowdScale: SCORING.crowdScale,
    },
  });
}
