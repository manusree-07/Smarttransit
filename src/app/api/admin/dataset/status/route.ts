import { unlink } from "node:fs/promises";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { datasetImports } from "@/db/schema";
import { fail, ok } from "@/lib/http";
import { platformStatus } from "@/lib/status";

export const dynamic = "force-dynamic";

export async function GET() {
  const datasets = await db.select().from(datasetImports).orderBy(desc(datasetImports.id));
  const status = await platformStatus();
  return ok({
    datasets: datasets.map((d) => ({ ...d, storedPath: undefined })),
    status,
    checkedAt: new Date().toISOString(),
  });
}

/** Deletes an uploaded dataset that is not active and not currently running. */
export async function DELETE(request: Request) {
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return fail("A valid dataset id is required.", 400);
  const [ds] = await db.select().from(datasetImports).where(eq(datasetImports.id, id)).limit(1);
  if (!ds) return fail("Dataset not found.", 404);
  if (ds.status === "processing" || ds.status === "validating") {
    return fail("This dataset is running a job. Wait for it to finish before deleting.", 409);
  }
  if (ds.isActive) {
    return fail("The active dataset cannot be deleted. Upload and process a replacement, then choose Replace existing.", 409);
  }
  if (ds.kind === "eticket" || ds.kind === "etm") {
    await db.execute(sql`DELETE FROM eticket_records WHERE dataset_id = ${id}`);
    await db.execute(sql`DELETE FROM eticket_exceptions WHERE dataset_id = ${id}`);
  }
  await db.delete(datasetImports).where(eq(datasetImports.id, id));
  if (ds.storedPath) await unlink(ds.storedPath).catch(() => undefined);
  return ok({ deleted: id });
}
