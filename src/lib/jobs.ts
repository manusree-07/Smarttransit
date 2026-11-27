import { and, eq, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { crowdModels, datasetImports } from "@/db/schema";
import { trainCrowdModel } from "./crowd-model";
import { previewPassengerFile, runEticketPass } from "./eticket";
import {
  buildGtfsReport,
  GTFS_FILE_NAMES,
  importGtfsSingleFile,
  importGtfsZip,
  parseTable,
  readGtfsEntries,
} from "./gtfs";
import { CsvStream } from "./csv";

type DatasetRow = typeof datasetImports.$inferSelect;

async function setStage(
  id: number,
  stage: string,
  progress: number,
  extra: Partial<typeof datasetImports.$inferInsert> = {},
): Promise<void> {
  await db
    .update(datasetImports)
    .set({ stage, progress: Math.max(0, Math.min(100, Math.round(progress))), ...extra })
    .where(eq(datasetImports.id, id));
}

async function loadDataset(id: number): Promise<DatasetRow> {
  const rows = await db.select().from(datasetImports).where(eq(datasetImports.id, id)).limit(1);
  const ds = rows[0];
  if (!ds) throw new Error("Dataset not found.");
  if (!ds.storedPath) throw new Error("The uploaded file is missing from storage.");
  return ds;
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Validation job: structural checks, referential integrity or passenger-record quality checks. */
export async function runValidateJob(id: number): Promise<void> {
  try {
    const ds = await loadDataset(id);
    await setStage(id, "Validating", 2, { status: "validating", errorMessage: null });
    const path = ds.storedPath as string;

    if (ds.kind === "gtfs") {
      const entries = await readGtfsEntries(path, ds.fileType === "gtfs_file" ? ds.originalFilename : undefined);
      const report = buildGtfsReport(entries, ds.fileType === "gtfs_zip" ? "zip" : "file");
      const recordCount = Number(report.stats.trips ?? 0);
      await db
        .update(datasetImports)
        .set({
          status: report.valid ? "validated" : "validation_failed",
          stage: report.valid ? "Validated" : "Validation failed",
          progress: 100,
          validation: report as unknown as Record<string, unknown>,
          recordCount,
          validatedAt: new Date(),
          errorMessage: report.valid ? null : report.errors.join(" "),
        })
        .where(eq(datasetImports.id, id));
      return;
    }

    const pass = await runEticketPass({
      path,
      fileName: ds.originalFilename,
      datasetId: id,
      mode: "validate",
      progress: (stage, pct) => setStage(id, stage, pct),
    });
    const errors: string[] = [];
    const warnings: string[] = [];
    if (pass.missingRequiredColumns.length > 0) {
      errors.push(`Required column(s) missing: ${pass.missingRequiredColumns.join(", ")}.`);
    }
    if (pass.totalRows === 0 && pass.missingRequiredColumns.length === 0) errors.push("The file contains no data rows.");
    if (pass.totalRows > 0 && pass.validRows === 0) errors.push("No valid passenger records were found.");
    if (pass.invalidRows > 0) warnings.push(`${pass.invalidRows.toLocaleString()} invalid rows will be excluded during processing.`);
    if (pass.duplicateRows > 0) warnings.push(`${pass.duplicateRows.toLocaleString()} exact duplicate rows will be excluded.`);
    if (pass.gtfsRouteCount === 0) {
      warnings.push("The GTFS bus timetable is not imported yet, so route mapping cannot be checked.");
    } else if (pass.validRows > 0) {
      const share = pass.routeMatchedRows / pass.validRows;
      warnings.push(`${(share * 100).toFixed(1)}% of valid rows match a GTFS route short name in validation.`);
    }
    const valid = errors.length === 0;
    await db
      .update(datasetImports)
      .set({
        status: valid ? "validated" : "validation_failed",
        stage: valid ? "Validated" : "Validation failed",
        progress: 100,
        recordCount: pass.totalRows,
        validation: { valid, errors, warnings, checkedAt: new Date().toISOString(), summary: pass } as unknown as Record<string, unknown>,
        validatedAt: new Date(),
        errorMessage: valid ? null : errors.join(" "),
      })
      .where(eq(datasetImports.id, id));
  } catch (err) {
    await db
      .update(datasetImports)
      .set({
        status: "validation_failed",
        stage: "Validation failed",
        errorMessage: errMessage(err),
        validatedAt: new Date(),
      })
      .where(eq(datasetImports.id, id));
  }
}

/** Processing job: imports GTFS, or maps and stores passenger records. */
export async function runProcessJob(id: number, replace: boolean): Promise<void> {
  try {
    const ds = await loadDataset(id);
    await setStage(id, "Processing", 1, { status: "processing", errorMessage: null });
    const path = ds.storedPath as string;

    if (ds.kind === "gtfs") {
      const others = await db
        .select({ id: datasetImports.id })
        .from(datasetImports)
        .where(and(eq(datasetImports.kind, "gtfs"), eq(datasetImports.isActive, true), ne(datasetImports.id, id)))
        .limit(1);
      if (others.length > 0 && !replace && ds.fileType === "gtfs_zip") {
        throw new Error("Another GTFS bus timetable is active. Choose 'Replace existing' to overwrite it.");
      }
      const progress = (stage: string, pct: number) => setStage(id, stage, pct);
      const summary =
        ds.fileType === "gtfs_zip"
          ? await importGtfsZip(path, progress)
          : await importGtfsSingleFile(path, ds.originalFilename, progress);
      if (ds.fileType === "gtfs_zip") {
        await db
          .update(datasetImports)
          .set({ isActive: false })
          .where(and(eq(datasetImports.kind, "gtfs"), ne(datasetImports.id, id)));
      }
      await db
        .update(datasetImports)
        .set({
          status: "processed",
          stage: "Processed",
          progress: 100,
          isActive: true,
          summary: summary as unknown as Record<string, unknown>,
          recordCount: summary.trips ?? summary.stopTimesUpserted ?? 0,
          processedAt: new Date(),
          errorMessage: null,
        })
        .where(eq(datasetImports.id, id));
      return;
    }

    const gtfsRoutes = await db.execute<{ n: number }>(sql`SELECT COUNT(*)::int AS n FROM bus_routes`);
    if (Number(gtfsRoutes.rows[0]?.n ?? 0) === 0) {
      throw new Error("Import the GTFS bus timetable before processing passenger records.");
    }
    if (replace) {
      const previous = await db
        .select({ id: datasetImports.id })
        .from(datasetImports)
        .where(and(eq(datasetImports.kind, ds.kind), ne(datasetImports.id, id)));
      for (const p of previous) {
        await db.execute(sql`DELETE FROM eticket_records WHERE dataset_id = ${p.id}`);
        await db.execute(sql`DELETE FROM eticket_exceptions WHERE dataset_id = ${p.id}`);
        await db
          .update(datasetImports)
          .set({ isActive: false, status: "uploaded", stage: "Replaced", recordCount: 0, summary: null })
          .where(eq(datasetImports.id, p.id));
      }
    }
    const summary = await runEticketPass({
      path,
      fileName: ds.originalFilename,
      datasetId: id,
      mode: "process",
      progress: (stage, pct) => setStage(id, stage, pct),
    });
    if (summary.missingRequiredColumns.length > 0) {
      throw new Error(`Required column(s) missing: ${summary.missingRequiredColumns.join(", ")}.`);
    }
    await db
      .update(datasetImports)
      .set({ isActive: false })
      .where(and(eq(datasetImports.kind, ds.kind), ne(datasetImports.id, id)));
    await db
      .update(datasetImports)
      .set({
        status: "processed",
        stage: "Processed",
        progress: 100,
        isActive: true,
        recordCount: summary.mappedRows,
        summary: summary as unknown as Record<string, unknown>,
        processedAt: new Date(),
        errorMessage: null,
      })
      .where(eq(datasetImports.id, id));
  } catch (err) {
    console.error("[SmartTransit] processing failed", err);
    await db
      .update(datasetImports)
      .set({
        status: "processing_failed",
        stage: "Processing failed",
        errorMessage: errMessage(err),
      })
      .where(eq(datasetImports.id, id));
  }
}

export async function runTrainJob(modelId: number, datasetId: number): Promise<void> {
  try {
    await trainCrowdModel(modelId, datasetId, async (stage, pct) => {
      await db.update(crowdModels).set({ stage, progress: pct }).where(eq(crowdModels.id, modelId));
    });
  } catch (err) {
    await db
      .update(crowdModels)
      .set({ status: "failed", stage: "Failed", errorMessage: errMessage(err) })
      .where(eq(crowdModels.id, modelId));
  }
}

/** Preview shown immediately after upload (columns and first rows, no full parse). */
export async function buildPreview(
  path: string,
  originalName: string,
  fileType: string,
): Promise<Record<string, unknown>> {
  if (fileType === "gtfs_zip") {
    const entries = await readGtfsEntries(path);
    const present = Object.keys(entries).sort();
    const sample = (name: string, limit: number) => {
      const bytes = entries[name];
      if (!bytes) return { columns: [] as string[], rows: [] as string[][] };
      const rows: string[][] = [];
      let columns: string[] = [];
      let n = 0;
      parseTable(bytes.subarray(0, Math.min(bytes.length, 200000)), (f) => {
        if (n++ < limit) rows.push(f);
      });
      const head = new CsvStream((f) => {
        if (columns.length === 0) columns = f;
      });
      head.push(new TextDecoder().decode(bytes.subarray(0, 4096)), true);
      return { columns, rows };
    };
    return {
      filesFound: present,
      expectedFiles: GTFS_FILE_NAMES,
      routes: sample("routes.txt", 5),
      stops: sample("stops.txt", 5),
    };
  }
  if (fileType === "gtfs_file") {
    const entries = await readGtfsEntries(path, originalName);
    const bytes = entries[originalName];
    if (!bytes) return { columns: [], rows: [] };
    const head = new TextDecoder().decode(bytes.subarray(0, 16384));
    const lines = head.split(/\r?\n/).slice(0, 9).map((l) => l.split(","));
    return { columns: lines[0] ?? [], rows: lines.slice(1, 9) };
  }
  return previewPassengerFile(path, originalName);
}

export const __unused = { datasetImports };
