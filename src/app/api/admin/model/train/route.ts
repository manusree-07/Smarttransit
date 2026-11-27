import { eq } from "drizzle-orm";
import { db } from "@/db";
import { crowdModels } from "@/db/schema";
import { fail, ok } from "@/lib/http";
import { runTrainJob } from "@/lib/jobs";
import { ALGORITHM } from "@/lib/crowd-model";
import { resolvePassengerDataset } from "@/lib/status";

export const dynamic = "force-dynamic";

/** Trains the crowd model on a processed passenger dataset (background job). */
export async function POST(request: Request) {
  let body: { datasetId?: unknown } = {};
  try {
    body = (await request.json()) as { datasetId?: unknown };
  } catch {
    body = {};
  }
  const requested = body.datasetId === undefined || body.datasetId === null ? null : Number(body.datasetId);
  if (requested !== null && (!Number.isInteger(requested) || requested <= 0)) {
    return fail("datasetId must be a positive integer.", 400);
  }
  const ds = await resolvePassengerDataset(requested);
  if (!ds) {
    return fail("E-ticketing dataset not uploaded or not processed. Upload, validate and process passenger records first.", 409);
  }
  const [model] = await db
    .insert(crowdModels)
    .values({
      datasetId: ds.id,
      algorithm: ALGORITHM,
      status: "training",
      stage: "Queued",
      progress: 0,
      isActive: false,
    })
    .returning();
  void runTrainModel(model.id, ds.id);
  return ok({ modelId: model.id, datasetId: ds.id, status: "training", message: "Model training started." }, 202);
}

async function runTrainModel(modelId: number, datasetId: number) {
  await db.update(crowdModels).set({ stage: "Starting" }).where(eq(crowdModels.id, modelId));
  await runTrainJob(modelId, datasetId);
}
