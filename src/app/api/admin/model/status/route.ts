import { desc } from "drizzle-orm";
import { db } from "@/db";
import { crowdModels } from "@/db/schema";
import { ok } from "@/lib/http";
import { summarizeModelRow } from "@/lib/status";
import { getSystemStatus } from "@/lib/system-status";

export const dynamic = "force-dynamic";

/** Model status: the "model" block is identical to GET /api/status (single source of truth). */
export async function GET() {
  const system = await getSystemStatus();
  const history = await db.select().from(crowdModels).orderBy(desc(crowdModels.id)).limit(10);
  return ok({ model: system.model, messages: system.messages, history: history.map((h) => ({ ...summarizeModelRow(h), metrics: undefined })) });
}
