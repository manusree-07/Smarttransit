import { ok } from "@/lib/http";
import { runVerification } from "@/lib/verify";

export const dynamic = "force-dynamic";

export async function GET() {
  return ok(await runVerification());
}
