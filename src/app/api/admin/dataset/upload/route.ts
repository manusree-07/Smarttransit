import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "@/db";
import { datasetImports } from "@/db/schema";
import { fail, ok } from "@/lib/http";
import { buildPreview } from "@/lib/jobs";

export const dynamic = "force-dynamic";

const MB = 1024 * 1024;
const FILE_TYPES = {
  gtfs_zip: { kind: "gtfs", exts: ["zip"], max: 250 * MB, label: "GTFS Bus Timetable Data (ZIP)" },
  gtfs_file: { kind: "gtfs", exts: ["txt"], max: 200 * MB, label: "GTFS Individual File (.txt)" },
  eticket_file: { kind: "eticket", exts: ["csv", "zip", "xlsx"], max: 300 * MB, label: "E-Ticketing Passenger Records" },
  etm_file: { kind: "etm", exts: ["csv", "zip", "xlsx"], max: 300 * MB, label: "ETM Records" },
} as const;

type FileType = keyof typeof FILE_TYPES;

const GTFS_SINGLE = new Set([
  "agency.txt",
  "stops.txt",
  "routes.txt",
  "trips.txt",
  "stop_times.txt",
  "calendar.txt",
  "calendar_dates.txt",
  "shapes.txt",
]);

/**
 * Receives an upload and records it. A dataset is marked "uploaded" only after the file has been
 * fully received and written to storage.
 */
export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail("The upload must be sent as multipart form data.", 400);
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Choose a non-empty file to upload.", 400, { field: "file" });

  const fileType = String(form.get("fileType") ?? "") as FileType;
  const spec = FILE_TYPES[fileType];
  if (!spec) return fail("Select a valid file type.", 400, { field: "fileType" });

  const datasetName = String(form.get("datasetName") ?? "").trim();
  if (datasetName.length < 3 || datasetName.length > 150) {
    return fail("Dataset name must be between 3 and 150 characters.", 400, { field: "datasetName" });
  }

  const baseName = path.basename(file.name);
  const ext = path.extname(baseName).slice(1).toLowerCase();
  if (!(spec.exts as readonly string[]).includes(ext)) {
    return fail(`${spec.label} accepts: ${spec.exts.map((e) => `.${e}`).join(", ")}.`, 400, { field: "file" });
  }
  if (fileType === "gtfs_file" && !GTFS_SINGLE.has(baseName)) {
    return fail(
      "Individual GTFS files must be named stops.txt, routes.txt, trips.txt, stop_times.txt, calendar.txt, calendar_dates.txt, shapes.txt or agency.txt.",
      400,
      { field: "file" },
    );
  }
  if (file.size > spec.max) return fail(`File is larger than ${Math.round(spec.max / MB)} MB.`, 413, { field: "file" });

  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length !== file.size) return fail("The upload was incomplete. Please try again.", 400);

  const dir = path.join(process.cwd(), "uploads");
  await mkdir(dir, { recursive: true });
  const storedPath = path.join(dir, `${Date.now()}-${baseName.replace(/[^a-zA-Z0-9._-]/g, "_")}`);
  await writeFile(storedPath, bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  let preview: Record<string, unknown> = {};
  try {
    preview = await buildPreview(storedPath, baseName, fileType);
  } catch (err) {
    preview = { error: err instanceof Error ? err.message : "Preview failed" };
  }

  const text = (key: string) => {
    const v = String(form.get(key) ?? "").trim();
    return v === "" ? null : v;
  };

  const [row] = await db
    .insert(datasetImports)
    .values({
      kind: spec.kind,
      fileType,
      datasetName,
      dataOrigin: text("dataOrigin"),
      city: text("city") ?? "Delhi",
      publisher: text("publisher"),
      sourceUrl: text("sourceUrl"),
      publishedDate: text("publishedDate"),
      lastUpdatedDate: text("lastUpdatedDate"),
      coverageNote: text("coverageNote"),
      note: text("note"),
      originalFilename: baseName,
      storedPath,
      fileSize: bytes.length,
      sha256,
      status: "uploaded",
      stage: "Uploaded",
      progress: 0,
      isActive: false,
      preview,
    })
    .returning();

  return ok({ dataset: { ...row, storedPath: undefined } }, 201);
}
