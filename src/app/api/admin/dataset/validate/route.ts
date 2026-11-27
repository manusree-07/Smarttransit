import { eq } from "drizzle-orm";
import { db } from "@/db";
import { datasetImports } from "@/db/schema";
import { fail, ok } from "@/lib/http";
import { runValidateJob } from "@/lib/jobs";

export const dynamic = "force-dynamic";

/** Starts validation in the background; poll /api/admin/dataset/status for progress. */
export async function POST(request: Request) {
  let body: { id?: unknown };
  try {
    body = (await request.json()) as { id?: unknown };
  } catch {
    return fail("Request body must be JSON with an id.", 400);
  }
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return fail("A valid dataset id is required.", 400);
  const [ds] = await db.select().from(datasetImports).where(eq(datasetImports.id, id)).limit(1);
  if (!ds) return fail("Dataset not found.", 404);
  if (ds.status === "validating" || ds.status === "processing") {
    return fail("A job is already running for this dataset.", 409);
  }
  await db
    .update(datasetImports)
    .set({ status: "validating", stage: "Queued for validation", progress: 0, errorMessage: null })
    .where(eq(datasetImports.id, id));
  void runValidateJob(id);
  return ok({ id, status: "validating", message: "Validation started." }, 202);
}
