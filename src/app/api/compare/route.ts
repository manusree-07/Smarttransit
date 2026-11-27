import { fail, ok } from "@/lib/http";
import { buildOptionsFromKeys, compareHighlights, SCORING } from "@/lib/journey";
import { istNow, isValidDate } from "@/lib/util";

export const dynamic = "force-dynamic";

const KEY_PATTERN = /^[A-Za-z0-9_\-]+~[A-Za-z0-9_\-]+~[A-Za-z0-9_\-]+(\|[A-Za-z0-9_\-]+~[A-Za-z0-9_\-]+~[A-Za-z0-9_\-]+)?$/;

/** Compare up to three journey options. Keys look like "tripId~boardStopId~alightStopId[|...]". */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const date = url.searchParams.get("date") ?? istNow().date;
  if (!isValidDate(date)) return fail("Date must be YYYY-MM-DD.", 400);
  const raw = (url.searchParams.get("options") ?? "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  if (raw.length === 0) return fail("Select at least one bus option to compare.", 400);
  if (raw.length > 3) return fail("You can compare up to three bus options at a time.", 400);
  const invalid = raw.filter((k) => !KEY_PATTERN.test(k));
  if (invalid.length > 0) return fail("One or more option keys are malformed.", 400, { invalid });

  const options = await buildOptionsFromKeys(raw, date);
  if (options.length === 0) {
    return fail("The selected options are no longer valid for the GTFS timetable. Search again to refresh them.", 404);
  }
  return ok({
    date,
    count: options.length,
    options,
    highlights: compareHighlights(options),
    scoring: { weights: SCORING.weights, note: SCORING.note },
  });
}
