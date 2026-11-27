import { eq } from "drizzle-orm";
import { db } from "@/db";
import { datasetImports } from "@/db/schema";
import { fail, ok } from "@/lib/http";
import { runProcessJob } from "@/lib/jobs";

export const dynamic = "force-dynamic";

/** Starts processing in the background. Requires a validated dataset. */
export async function POST(request: Request) {
  let body: { id?: unknown; replace?: unknown };
  try {
    body = (await request.json()) as { id?: unknown; replace?: unknown };
  } catch {
    return fail("Request body must be JSON with an id.", 400);
  }
  const id = Number(body.id);
  const replace = body.replace === true || body.replace === "true";
  if (!Number.isInteger(id) || id <= 0) return fail("A valid dataset id is required.", 400);
  const [ds] = await db.select().from(datasetImports).where(eq(datasetImports.id, id)).limit(1);
  if (!ds) return fail("Dataset not found.", 404);
  if (ds.status === "validating" || ds.status === "processing") {
    return fail("A job is already running for this dataset.", 409);
  }
  if (ds.status === "uploaded" || ds.status === "validation_failed") {
    return fail("Validate the dataset successfully before processing it.", 409, { status: ds.status });
  }
  await db
    .update(datasetImports)
    .set({ status: "processing", stage: "Queued for processing", progress: 0, errorMessage: null })
    .where(eq(datasetImports.id, id));
  void runProcessJob(id, replace);
  return ok({ id, status: "processing", replace, message: "Processing started." }, 202);
}
