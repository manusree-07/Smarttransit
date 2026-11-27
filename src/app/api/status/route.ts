import { ok } from "@/lib/http";
import { getSystemStatus } from "@/lib/system-status";

export const dynamic = "force-dynamic";

/** Single source of truth for GTFS, e-ticketing, ETM and crowd model status. */
export async function GET() {
  return ok(await getSystemStatus());
}
