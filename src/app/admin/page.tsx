"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, CheckCircle2, Database, FileUp, Play, RefreshCw, ShieldAlert, Trash2, UploadCloud, Wrench } from "lucide-react";
import { EmptyState, Notice, PageHeader, StatusPill, Stat, btnPrimary, btnSecondary, card, container, fmtNum, inputCls, labelCls } from "@/components/ui";
import { ApiError, apiGet, apiSend } from "@/lib/client/api";
import { useSystemStatus } from "@/lib/client/use-system-status";

type Dataset = {
  id: number;
  kind: "gtfs" | "eticket" | "etm";
  fileType: "gtfs_zip" | "gtfs_file" | "eticket_file" | "etm_file";
  datasetName: string;
  dataOrigin: string | null;
  city: string;
  publisher: string | null;
  sourceUrl: string | null;
  publishedDate: string | null;
  lastUpdatedDate: string | null;
  coverageNote: string | null;
  note: string | null;
  originalFilename: string;
  fileSize: number;
  sha256: string | null;
  status: string;
  stage: string | null;
  progress: number;
  recordCount: number;
  isActive: boolean;
  preview: { columns?: string[]; rows?: string[][]; filesFound?: string[]; error?: string } | null;
  validation: Record<string, unknown> | null;
  summary: Record<string, unknown> | null;
  errorMessage: string | null;
  uploadedAt: string;
  validatedAt: string | null;
  processedAt: string | null;
};

type ModelRow = {
  id: number;
  status: string;
  stage: string | null;
  progress: number;
  isActive: boolean;
  trainingRows: number;
  featureNames: string[] | null;
  metrics: Record<string, unknown> | null;
  thresholds: { p50: number; p75: number; p90: number; n: number } | null;
  errorMessage: string | null;
  trainedAt: string | null;
  datasetId: number;
};

type StatusResponse = {
  datasets: Dataset[];
  status: {
    gtfs: { active: { id: number; name: string } | null; counts: { routes: number; stops: number; trips: number; stopTimes: number } };
    passenger: { uploaded: boolean; processed: boolean; active: { id: number; name: string } | null };
    model: { active: ModelRow | null; latest: ModelRow | null };
  };
};

const FILE_TYPES = [
  { value: "gtfs_zip", label: "GTFS Bus Timetable Data (ZIP)", accept: ".zip", kind: "gtfs" },
  { value: "gtfs_file", label: "GTFS Individual File (.txt)", accept: ".txt", kind: "gtfs" },
  { value: "eticket_file", label: "E-Ticketing Passenger Records (CSV, Excel or ZIP)", accept: ".csv,.zip,.xlsx", kind: "eticket" },
  { value: "etm_file", label: "ETM Records (CSV, Excel or ZIP)", accept: ".csv,.zip,.xlsx", kind: "etm" },
] as const;

type FileTypeValue = (typeof FILE_TYPES)[number]["value"];

const KIND_LABEL: Record<string, string> = { gtfs: "GTFS timetable", eticket: "E-ticketing records", etm: "ETM records" };

function bytes(n: number): string {
  if (n > 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n > 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

function datasetStatusKey(d: Dataset): string {
  return d.status;
}

export default function AdminPage() {
  const [statusData, setStatusData] = useState<StatusResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fileType, setFileType] = useState<FileTypeValue>("gtfs_zip");
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [form, setForm] = useState({
    datasetName: "",
    dataOrigin: "",
    city: "Delhi",
    publisher: "",
    sourceUrl: "",
    publishedDate: "",
    lastUpdatedDate: "",
    coverageNote: "",
    note: "",
  });
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);
  const [current, setCurrent] = useState<Dataset | null>(null);
  const [replace, setReplace] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [trainDataset, setTrainDataset] = useState<string>("");
  const [training, setTraining] = useState(false);
  const [trainMsg, setTrainMsg] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { status: sys, refresh: refreshSys } = useSystemStatus();
  const [verify, setVerify] = useState<Record<string, unknown> | null>(null);
  const [verifying, setVerifying] = useState(false);

  const runVerify = async () => {
    setVerifying(true);
    try {
      setVerify(await apiGet<Record<string, unknown>>("/api/admin/verify"));
    } catch (err) {
      setVerify({ error: err instanceof Error ? err.message : "Verification failed." });
    } finally {
      setVerifying(false);
    }
  };

  const refresh = useCallback(async () => {
    try {
      refreshSys();
      const d = await apiGet<StatusResponse>("/api/admin/dataset/status");
      setStatusData(d);
      setLoadError(null);
      setCurrent((c) => (c ? d.datasets.find((x) => x.id === c.id) ?? c : c));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Status could not be loaded.");
    }
  }, [refreshSys]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const running = useMemo(() => {
    if (!statusData) return false;
    return (
      statusData.datasets.some((d) => d.status === "validating" || d.status === "processing") ||
      statusData.status.model.latest?.status === "training"
    );
  }, [statusData]);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(refresh, 2500);
    return () => clearInterval(t);
  }, [running, refresh]);

  const type = FILE_TYPES.find((t) => t.value === fileType) ?? FILE_TYPES[0];
  const isPassenger = type.kind !== "gtfs";

  const pickFile = (f: File | null) => {
    setUploadMsg(null);
    if (!f) return setFile(null);
    const ext = `.${f.name.split(".").pop()?.toLowerCase() ?? ""}`;
    const allowed = type.accept.split(",");
    if (!allowed.includes(ext)) {
      setUploadMsg({ tone: "error", text: `This file type accepts ${type.accept}. "${f.name}" is not supported for this dataset type.` });
      setFile(null);
      return;
    }
    setFile(f);
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) pickFile(f);
  };

  const upload = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) {
      setUploadMsg({ tone: "error", text: "Choose or drop a file first." });
      return;
    }
    if (form.datasetName.trim().length < 3) {
      setUploadMsg({ tone: "error", text: "Enter a dataset name (at least 3 characters)." });
      return;
    }
    setUploading(true);
    setUploadMsg({ tone: "info", text: `Uploading ${file.name} (${bytes(file.size)})…` });
    const fd = new FormData();
    fd.append("file", file);
    fd.append("fileType", fileType);
    for (const [k, v] of Object.entries(form)) fd.append(k, v);
    try {
      const res = await fetch("/api/admin/dataset/upload", { method: "POST", body: fd, cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { dataset?: Dataset; error?: string };
      if (!res.ok || !data.dataset) throw new ApiError(data.error ?? `Upload failed (${res.status})`, res.status);
      setCurrent(data.dataset);
      setUploadMsg({ tone: "success", text: `Upload received. ${file.name} is stored as "Uploaded". Validate it before processing.` });
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      refresh();
    } catch (err) {
      setUploadMsg({ tone: "error", text: err instanceof Error ? err.message : "Upload failed." });
    } finally {
      setUploading(false);
    }
  };

  const act = async (d: Dataset, action: "validate" | "process" | "delete") => {
    setBusyId(d.id);
    setCurrent(d);
    try {
      if (action === "validate") await apiSend("/api/admin/dataset/validate", "POST", { id: d.id });
      if (action === "process") await apiSend("/api/admin/dataset/process", "POST", { id: d.id, replace: d.kind === "gtfs" ? replace : replace });
      if (action === "delete") {
        if (!window.confirm(`Delete "${d.datasetName}"? This removes the uploaded file and its records.`)) return;
        await apiSend(`/api/admin/dataset/status?id=${d.id}`, "DELETE");
        if (current?.id === d.id) setCurrent(null);
      }
      await refresh();
    } catch (err) {
      setUploadMsg({ tone: "error", text: err instanceof Error ? err.message : "Action failed." });
    } finally {
      setBusyId(null);
    }
  };

  const train = async () => {
    setTraining(true);
    setTrainMsg(null);
    try {
      const body = trainDataset ? { datasetId: Number(trainDataset) } : {};
      await apiSend("/api/admin/model/train", "POST", body);
      setTrainMsg("Training started. Progress updates appear below.");
      refresh();
    } catch (err) {
      setTrainMsg(err instanceof Error ? err.message : "Training could not be started.");
    } finally {
      setTraining(false);
    }
  };

  const datasets = statusData?.datasets ?? [];
  const eticket = datasets.find((d) => d.kind === "eticket");
  const etm = datasets.find((d) => d.kind === "etm");
  const gtfs = statusData?.status.gtfs;
  const model: ModelRow | null = sys
    ? {
        id: sys.model.latestId ?? 0,
        status: sys.model.state,
        stage: sys.model.state === "training" ? sys.model.latestStage : sys.model.state === "ready" ? "Ready" : sys.model.reason,
        progress: sys.model.latestProgress,
        isActive: sys.model.state === "ready",
        trainingRows: sys.model.trainingRows ?? 0,
        featureNames: ((sys.model.metrics as { features?: string[] } | null)?.features ?? null),
        metrics: (sys.model.metrics as Record<string, unknown> | null) ?? null,
        thresholds: (sys.model.thresholds as ModelRow["thresholds"]) ?? null,
        errorMessage: sys.model.state === "failed" ? sys.model.reason : null,
        trainedAt: sys.model.trainedAt ? String(sys.model.trainedAt) : null,
        datasetId: sys.model.datasetId ?? 0,
      }
    : null;
  const processedPassenger = datasets.filter((d) => (d.kind === "eticket" || d.kind === "etm") && d.status === "processed");

  const reportFor = (d: Dataset) => {
    const v = (d.validation ?? null) as null | { valid?: boolean; errors?: string[]; warnings?: string[]; stats?: Record<string, unknown>; summary?: Record<string, unknown>; integrity?: Record<string, number> };
    return v;
  };

  return (
    <div className="pb-16">
      <div className={`${container} py-10`}>
        <PageHeader eyebrow="Admin dashboard" title="Datasets, validation and crowd model" description="Upload official data, validate it, process it into the timetable and passenger tables, and train the crowd prediction model.">
          <button type="button" onClick={refresh} className={btnSecondary}>
            <RefreshCw size={16} aria-hidden="true" /> Refresh
          </button>
        </PageHeader>

        {loadError ? <div className="mt-6"><Notice tone="error">{loadError}</Notice></div> : null}

        <section className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4" aria-label="Dataset status">
          <div className={card}>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">GTFS bus timetable</p>
            <div className="mt-2"><StatusPill status={sys?.gtfs.state ?? "checking"} /></div>
            <p className="mt-3 text-sm text-slate-700">{gtfs?.active ? gtfs.active.name : "No active timetable"}</p>
            <p className="mt-1 text-xs text-slate-500">
              {fmtNum(gtfs?.counts.routes)} routes · {fmtNum(gtfs?.counts.stops)} stops · {fmtNum(gtfs?.counts.trips)} trips
            </p>
          </div>
          <div className={card}>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">E-ticketing dataset</p>
            <div className="mt-2"><StatusPill status={sys?.eticket.state ?? "checking"} /></div>
            <p className="mt-3 text-sm text-slate-700">{eticket ? eticket.datasetName : "E-ticketing dataset not uploaded"}</p>
            {sys && sys.eticket.mappedRows !== null ? <p className="mt-1 text-xs text-slate-500">{fmtNum(sys.eticket.mappedRows)} mapped of {fmtNum(sys.eticket.totalRows)} file rows</p> : null}
          </div>
          <div className={card}>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">ETM records</p>
            <div className="mt-2"><StatusPill status={sys?.etm.state ?? "checking"} /></div>
            <p className="mt-3 text-sm text-slate-700">{etm ? etm.datasetName : "No separate ETM dataset uploaded"}</p>
          </div>
          <div className={card}>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Crowd prediction model</p>
            <div className="mt-2"><StatusPill status={model ? model.status : "checking"} /></div>
            <p className="mt-3 text-sm text-slate-700">{!model ? "Checking…" : model.status === "ready" ? "Trained and serving predictions" : model.status === "training" ? "Training in progress" : model.status === "failed" ? `Failed: ${model.errorMessage ?? ""}` : "Crowd prediction model not trained"}</p>
            {model?.status === "training" ? <p className="mt-1 text-xs text-slate-500">{model.stage} · {model.progress}%</p> : null}
          </div>
        </section>

        <section className={`${card} mt-8`} aria-labelledby="upload-heading">
          <div className="flex items-center gap-2">
            <UploadCloud size={20} className="text-brand-600" aria-hidden="true" />
            <h2 id="upload-heading" className="text-xl font-semibold text-forest">Upload and validate</h2>
          </div>
          <p className="mt-1 text-sm text-slate-600">Files are marked Uploaded only after the server has received and stored them. Validation and processing run as background jobs.</p>

          <form onSubmit={upload} className="mt-6 grid gap-6 xl:grid-cols-[1fr_1fr]" noValidate>
            <div className="space-y-4">
              <div>
                <label htmlFor="file-type" className={labelCls}>File type</label>
                <select id="file-type" value={fileType} onChange={(e) => { setFileType(e.target.value as FileTypeValue); setFile(null); setUploadMsg(null); }} className={inputCls}>
                  {FILE_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
                <p className="mt-1.5 text-xs text-slate-500">
                  {fileType === "gtfs_zip" ? "Full official GTFS bus archive. Required files: agency, stops, routes, trips, stop_times and a calendar." : null}
                  {fileType === "gtfs_file" ? "One GTFS text file (stops, routes, trips, stop_times, calendar, calendar_dates, shapes or agency). It is checked against the current timetable." : null}
                  {fileType === "eticket_file" ? "Passenger ticket export. Required columns: route, start_stop_name, end_stop_name, created_at, passenger_count." : null}
                  {fileType === "etm_file" ? "Separate ETM export with the same required columns. Stored as its own dataset." : null}
                </p>
              </div>
              <div>
                <label htmlFor="ds-name" className={labelCls}>Dataset name</label>
                <input id="ds-name" value={form.datasetName} onChange={(e) => setForm({ ...form, datasetName: e.target.value })} className={inputCls} placeholder="e.g. Delhi bus GTFS, October 2026 snapshot" />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="ds-origin" className={labelCls}>Data origin</label>
                  <input id="ds-origin" value={form.dataOrigin} onChange={(e) => setForm({ ...form, dataOrigin: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label htmlFor="ds-city" className={labelCls}>City</label>
                  <input id="ds-city" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label htmlFor="ds-publisher" className={labelCls}>Publisher</label>
                  <input id="ds-publisher" value={form.publisher} onChange={(e) => setForm({ ...form, publisher: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label htmlFor="ds-url" className={labelCls}>Source URL</label>
                  <input id="ds-url" value={form.sourceUrl} onChange={(e) => setForm({ ...form, sourceUrl: e.target.value })} className={inputCls} placeholder="https://" />
                </div>
                <div>
                  <label htmlFor="ds-pub" className={labelCls}>Published date</label>
                  <input id="ds-pub" type="date" value={form.publishedDate} onChange={(e) => setForm({ ...form, publishedDate: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label htmlFor="ds-upd" className={labelCls}>Last updated date</label>
                  <input id="ds-upd" type="date" value={form.lastUpdatedDate} onChange={(e) => setForm({ ...form, lastUpdatedDate: e.target.value })} className={inputCls} />
                </div>
              </div>
              <div>
                <label htmlFor="ds-coverage" className={labelCls}>{isPassenger ? "Coverage note (record period, stops, routes)" : "Coverage note (service period, feed scope)"}</label>
                <input id="ds-coverage" value={form.coverageNote} onChange={(e) => setForm({ ...form, coverageNote: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label htmlFor="ds-note" className={labelCls}>Note</label>
                <textarea id="ds-note" rows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={inputCls} />
              </div>
            </div>

            <div className="space-y-4">
              <div
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                onClick={() => fileInput.current?.click()}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") fileInput.current?.click(); }}
                role="button"
                tabIndex={0}
                aria-label="Drop a file here or press to browse"
                className={`flex min-h-[200px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-8 text-center transition ${dragging ? "border-brand bg-brand-50" : "border-slate-300 bg-slate-50 hover:border-brand/60 hover:bg-brand-50/50"}`}
              >
                <FileUp size={34} className="text-brand-600" aria-hidden="true" />
                <p className="mt-3 font-semibold text-forest">Drag and drop the file here</p>
                <p className="mt-1 text-xs text-slate-500">or click to browse · accepts {type.accept}</p>
                <input ref={fileInput} type="file" accept={type.accept} className="sr-only" onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
              </div>
              {file ? (
                <div className="flex items-center justify-between gap-3 rounded-xl bg-white p-4 ring-1 ring-black/5">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-forest">{file.name}</p>
                    <p className="text-xs text-slate-500">{bytes(file.size)} · selected, not uploaded yet</p>
                  </div>
                  <button type="button" onClick={() => setFile(null)} className="text-xs font-semibold text-slate-500 hover:text-red-600">Remove</button>
                </div>
              ) : null}
              {uploadMsg ? <Notice tone={uploadMsg.tone === "info" ? "info" : uploadMsg.tone === "success" ? "success" : "error"}>{uploadMsg.text}</Notice> : null}
              <div className="flex flex-wrap gap-3">
                <button type="submit" disabled={!file || uploading} className={btnPrimary}>
                  <UploadCloud size={16} aria-hidden="true" /> {uploading ? "Uploading…" : "Upload"}
                </button>
              </div>

              {current ? (
                <div className="rounded-2xl bg-white p-5 ring-1 ring-black/5">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill status={current.status} />
                    <span className="text-sm font-semibold text-forest">{current.datasetName}</span>
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                    <div><dt className="text-xs text-slate-500">File</dt><dd className="truncate font-medium">{current.originalFilename}</dd></div>
                    <div><dt className="text-xs text-slate-500">File size</dt><dd>{bytes(current.fileSize)}</dd></div>
                    <div><dt className="text-xs text-slate-500">Uploaded</dt><dd>{new Date(current.uploadedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</dd></div>
                    <div><dt className="text-xs text-slate-500">Records</dt><dd>{fmtNum(current.recordCount)}</dd></div>
                    <div><dt className="text-xs text-slate-500">Validation</dt><dd>{current.validatedAt ? (current.status === "validation_failed" ? "Failed" : "Passed") : "Not run"}</dd></div>
                    <div><dt className="text-xs text-slate-500">Processing</dt><dd>{current.processedAt ? (current.status === "processing_failed" ? "Failed" : "Completed") : "Not run"}</dd></div>
                  </dl>
                  {current.sha256 ? <p className="mt-3 break-all text-[11px] text-slate-500">SHA-256 {current.sha256}</p> : null}
                  {current.preview && current.preview.columns && current.preview.columns.length > 0 ? (
                    <div className="mt-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">File preview · {current.preview.columns.length} columns</p>
                      <div className="mt-2 max-h-56 overflow-auto rounded-xl ring-1 ring-black/5">
                        <table className="w-full text-left text-xs">
                          <thead className="sticky top-0 bg-slate-50"><tr>{current.preview.columns.map((c) => <th key={c} className="px-2 py-1.5 font-semibold text-slate-600">{c}</th>)}</tr></thead>
                          <tbody>
                            {(current.preview.rows ?? []).slice(0, 8).map((r, i) => (
                              <tr key={i} className="border-t border-slate-100">{r.map((cell, j) => <td key={j} className="max-w-[180px] truncate px-2 py-1.5 text-slate-700">{cell}</td>)}</tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}
                  {current.preview?.filesFound ? <p className="mt-3 text-xs text-slate-500">GTFS files found: {current.preview.filesFound.join(", ")}</p> : null}
                  <div className="mt-5 flex flex-wrap items-center gap-3">
                    <button type="button" disabled={busyId === current.id || current.status === "validating" || current.status === "processing"} onClick={() => act(current, "validate")} className={btnSecondary}>
                      <CheckCircle2 size={16} aria-hidden="true" /> Validate
                    </button>
                    <button type="button" disabled={busyId === current.id || !["validated", "processed", "processing_failed"].includes(current.status)} onClick={() => act(current, "process")} className={btnPrimary}>
                      <Play size={16} aria-hidden="true" /> Process
                    </button>
                    <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                      <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className="h-4 w-4 accent-brand" />
                      Replace existing (overwrites the active dataset of this type)
                    </label>
                  </div>
                  {current.status === "uploaded" ? <p className="mt-3 text-xs text-slate-500">Validate this file before processing it.</p> : null}
                  {(current.status === "validating" || current.status === "processing") ? (
                    <div className="mt-4" aria-live="polite">
                      <div className="flex justify-between text-xs text-slate-600"><span>{current.stage}</span><span>{current.progress}%</span></div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${current.progress}%` }} />
                      </div>
                    </div>
                  ) : null}
                  {current.errorMessage ? <div className="mt-4"><Notice tone="error">{current.errorMessage}</Notice></div> : null}
                </div>
              ) : null}
            </div>
          </form>
        </section>

        {current && reportFor(current) ? (
          <section className={`${card} mt-8`} aria-label="Validation report">
            <h2 className="text-lg font-semibold text-forest">Validation report · {current.datasetName}</h2>
            {(() => {
              const v = reportFor(current)!;
              const errs = (v.errors ?? []) as string[];
              const warns = (v.warnings ?? []) as string[];
              const s = (v.summary ?? {}) as Record<string, unknown>;
              const stats = (v.stats ?? {}) as Record<string, unknown>;
              const isGtfs = current.kind === "gtfs";
              return (
                <div className="mt-4 space-y-4">
                  <div className="grid gap-3 md:grid-cols-4">
                    {isGtfs ? (
                      <>
                        <Stat label="Bus routes" value={fmtNum(Number(stats.busRoutes ?? 0))} />
                        <Stat label="Stops" value={fmtNum(Number(stats.stops ?? 0))} />
                        <Stat label="Trips" value={fmtNum(Number(stats.trips ?? 0))} />
                        <Stat label="Stop times" value={fmtNum(Number(stats.stopTimes ?? 0))} hint={`Shapes ${fmtNum(Number(stats.shapes ?? 0))}`} />
                      </>
                    ) : (
                      <>
                        <Stat label="Total rows" value={fmtNum(Number(s.totalRows ?? 0))} />
                        <Stat label="Valid rows" value={fmtNum(Number(s.validRows ?? 0))} hint={`Invalid ${fmtNum(Number(s.invalidRows ?? 0))}`} />
                        <Stat label="Duplicate rows" value={fmtNum(Number(s.duplicateRows ?? 0))} />
                        <Stat label="Route names matched to GTFS" value={fmtNum(Number(s.routeMatchedRows ?? 0))} hint={`Routes in data ${fmtNum(Number(s.routesInData ?? 0))}`} />
                      </>
                    )}
                  </div>
                  {errs.length > 0 ? (
                    <Notice tone="error">
                      <p className="font-semibold">Errors</p>
                      <ul className="mt-1 list-disc pl-5">{errs.map((x) => <li key={x}>{x}</li>)}</ul>
                    </Notice>
                  ) : (
                    <Notice tone="success">Validation passed{errs.length === 0 && (v.valid ?? false) ? "." : "."}</Notice>
                  )}
                  {warns.length > 0 ? (
                    <Notice tone="warn">
                      <p className="font-semibold">Warnings</p>
                      <ul className="mt-1 list-disc pl-5">{warns.map((x) => <li key={x}>{x}</li>)}</ul>
                    </Notice>
                  ) : null}
                  {!isGtfs && s.missingValues && Object.keys(s.missingValues as object).length > 0 ? (
                    <p className="text-xs text-slate-600">Missing values: {Object.entries(s.missingValues as Record<string, number>).map(([k, n]) => `${k} (${fmtNum(n)})`).join(", ")}</p>
                  ) : !isGtfs ? <p className="text-xs text-slate-600">Missing values: none recorded in required and optional columns.</p> : null}
                  {v.integrity ? <p className="text-xs text-slate-600">Integrity checks: {Object.entries(v.integrity).map(([k, n]) => `${k} ${fmtNum(n)}`).join(" · ")}</p> : null}
                </div>
              );
            })()}
          </section>
        ) : null}

        {current && current.summary && current.kind !== "gtfs" && current.status === "processed" ? (
          <section className={`${card} mt-8`} aria-label="Processing summary">
            <h2 className="text-lg font-semibold text-forest">Processing summary · {current.datasetName}</h2>
            {(() => {
              const s = current.summary as Record<string, unknown>;
              const unm = (s.unmappedReasons ?? {}) as Record<string, number>;
              const routes = (s.unmappedRoutes ?? []) as { name: string; rows: number }[];
              const top = (s.topRoutes ?? []) as { routeName: string; passengers: number; records: number }[];
              return (
                <div className="mt-4 space-y-5">
                  <div className="grid gap-3 md:grid-cols-4">
                    <Stat label="Total records" value={fmtNum(Number(s.totalRows ?? 0))} />
                    <Stat label="Valid records" value={fmtNum(Number(s.validRows ?? 0))} hint={`Invalid ${fmtNum(Number(s.invalidRows ?? 0))} · Duplicates ${fmtNum(Number(s.duplicateRows ?? 0))}`} />
                    <Stat label="Mapped to GTFS" value={fmtNum(Number(s.mappedRows ?? 0))} hint={`${fmtNum(Number(s.mappedRoutes ?? 0))} routes`} />
                    <Stat label="Unmapped" value={fmtNum(Number(s.unmappedRows ?? 0))} hint="Kept as counts and sampled in the database" />
                  </div>
                  <div className="grid gap-5 lg:grid-cols-2">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Unmapped reasons</p>
                      <ul className="mt-2 space-y-1.5 text-sm">
                        {Object.entries(unm).map(([k, n]) => (
                          <li key={k} className="flex justify-between rounded-lg bg-slate-50 px-3 py-2"><span>{k.replace(/_/g, " ")}</span><span className="font-semibold">{fmtNum(n)}</span></li>
                        ))}
                        {Object.keys(unm).length === 0 ? <li className="text-slate-500">None</li> : null}
                      </ul>
                      <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Most frequent unmapped route names</p>
                      <p className="mt-1 text-xs text-slate-600">{routes.slice(0, 10).map((r) => `${r.name} (${fmtNum(r.rows)})`).join(", ") || "None"}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Top mapped routes</p>
                      <ul className="mt-2 space-y-1.5 text-sm">
                        {top.slice(0, 8).map((r) => (
                          <li key={r.routeName} className="flex justify-between rounded-lg bg-slate-50 px-3 py-2"><span>{r.routeName}</span><span className="font-semibold">{fmtNum(r.passengers)} pax</span></li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">Date range {(s.dateRange as { from: string; to: string } | null)?.from ?? "-"} to {(s.dateRange as { from: string; to: string } | null)?.to ?? "-"} · Processing time {fmtNum(Number(s.durationMs ?? 0) / 1000, 1)} s</p>
                </div>
              );
            })()}
          </section>
        ) : null}

        <section className={`${card} mt-8`} aria-labelledby="datasets-heading">
          <div className="flex items-center justify-between gap-3">
            <h2 id="datasets-heading" className="inline-flex items-center gap-2 text-xl font-semibold text-forest">
              <Database size={18} aria-hidden="true" /> Dataset management
            </h2>
            <span className="text-xs text-slate-500">{datasets.length} datasets</span>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="py-2.5 pr-3 font-semibold">Dataset</th>
                  <th className="py-2.5 pr-3 font-semibold">Type</th>
                  <th className="py-2.5 pr-3 font-semibold">File</th>
                  <th className="py-2.5 pr-3 font-semibold">Uploaded</th>
                  <th className="py-2.5 pr-3 font-semibold">Records</th>
                  <th className="py-2.5 pr-3 font-semibold">Status</th>
                  <th className="py-2.5 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {datasets.map((d) => (
                  <tr key={d.id} className="border-b border-slate-100 align-top">
                    <td className="py-3 pr-3">
                      <p className="font-semibold text-forest">{d.datasetName}</p>
                      <p className="text-xs text-slate-500">{d.isActive ? "Active" : "Inactive"} · {d.dataOrigin ?? d.publisher ?? ""}</p>
                      {d.errorMessage ? <p className="mt-1 max-w-md text-xs text-red-700">{d.errorMessage}</p> : null}
                    </td>
                    <td className="py-3 pr-3 text-slate-700">{KIND_LABEL[d.kind]}</td>
                    <td className="py-3 pr-3 text-xs text-slate-600">{d.originalFilename}<br />{bytes(d.fileSize)}</td>
                    <td className="py-3 pr-3 text-xs text-slate-600">{new Date(d.uploadedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</td>
                    <td className="py-3 pr-3">{fmtNum(d.recordCount)}<br /><span className="text-xs text-slate-500">{d.kind === "gtfs" ? "trips" : d.status === "processed" ? `mapped of ${fmtNum(Number((d.summary as Record<string, unknown> | null)?.totalRows ?? 0))} rows` : "rows"}</span></td>
                    <td className="py-3 pr-3"><StatusPill status={datasetStatusKey(d)} /></td>
                    <td className="py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <button type="button" disabled={busyId === d.id || d.status === "validating" || d.status === "processing"} onClick={() => act(d, "validate")} className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-forest ring-1 ring-forest/15 hover:bg-forest/5 disabled:opacity-40">Validate</button>
                        <button type="button" disabled={busyId === d.id || !["validated", "processed", "processing_failed"].includes(d.status)} onClick={() => act(d, "process")} className="rounded-lg bg-brand px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-600 disabled:opacity-40">Process</button>
                        <button type="button" disabled={busyId === d.id || d.isActive || d.status === "processing" || d.status === "validating"} onClick={() => act(d, "delete")} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-red-700 ring-1 ring-red-200 hover:bg-red-50 disabled:opacity-40"><Trash2 size={12} aria-hidden="true" /> Delete</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {datasets.length === 0 ? (
              <div className="py-6"><EmptyState title="No datasets yet">Upload the GTFS bus timetable first, then the e-ticketing records.</EmptyState></div>
            ) : null}
          </div>
          {!eticket && !etm && datasets.some((d) => d.kind === "gtfs") ? (
            <div className="mt-4"><Notice tone="info">E-ticketing dataset not uploaded. Crowd prediction stays unavailable until passenger records are uploaded, processed and used to train the model.</Notice></div>
          ) : null}
          {processedPassenger.length === 0 && datasets.length > 0 ? null : null}
        </section>

        <section className={`${card} mt-8`} aria-labelledby="model-heading">
          <div className="flex items-center gap-2">
            <Wrench size={18} className="text-brand-600" aria-hidden="true" />
            <h2 id="model-heading" className="text-xl font-semibold text-forest">Crowd prediction model</h2>
          </div>
          <p className="mt-1 text-sm text-slate-600">Random Forest regression on processed passenger records. Training uses the first 70% of service days for learning, the next block for validation, and the final days for testing.</p>

          {!sys ? (
            <p className="mt-5 text-sm text-slate-500">Checking dataset status…</p>
          ) : sys.eticket.state !== "processed" && sys.etm.state !== "processed" ? (
            <div className="mt-5"><Notice tone="warn">E-ticketing dataset not uploaded or not processed yet. Crowd prediction model not trained.</Notice></div>
          ) : (
            <div className="mt-5 flex flex-wrap items-end gap-3">
              <div className="min-w-[260px] flex-1">
                <label htmlFor="train-ds" className={labelCls}>Passenger dataset</label>
                <select id="train-ds" value={trainDataset} onChange={(e) => setTrainDataset(e.target.value)} className={inputCls}>
                  <option value="">Active processed dataset</option>
                  {processedPassenger.map((d) => (
                    <option key={d.id} value={d.id}>{d.datasetName}</option>
                  ))}
                </select>
              </div>
              <button type="button" disabled={training || model?.status === "training"} onClick={train} className={btnPrimary}>
                <Play size={16} aria-hidden="true" /> {model?.status === "training" ? "Training…" : "Train crowd model"}
              </button>
            </div>
          )}
          {trainMsg ? <div className="mt-4"><Notice tone="info">{trainMsg}</Notice></div> : null}

          {model ? (
            <div className="mt-6 space-y-5">
              <div className="flex flex-wrap items-center gap-3">
                <StatusPill status={model.status} />
                <span className="text-sm text-slate-700">{model.status === "training" ? `${model.stage} · ${model.progress}%` : model.stage}</span>
                {model.isActive ? <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-600">Active for predictions</span> : null}
              </div>
              {model.status === "training" ? (
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" aria-live="polite">
                  <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${model.progress}%` }} />
                </div>
              ) : null}
              {model.errorMessage ? <Notice tone="error">{model.errorMessage}</Notice> : null}
              {model.status === "ready" && model.metrics ? (
                (() => {
                  const m = model.metrics as Record<string, unknown>;
                  const split = (m.split ?? {}) as Record<string, unknown>;
                  const test = (m.test ?? {}) as Record<string, { rows: number; mae: number | null; rmse: number | null; r2: number | null }>;
                  const val = (m.validation ?? {}) as Record<string, { rows: number; mae: number | null; rmse: number | null; r2: number | null }>;
                  const rows: [string, string][] = [
                    ["model", "Random Forest (this model)"],
                    ["baseline_route_hour_mean", "Baseline: route-hour training mean"],
                    ["baseline_network_hour_mean", "Baseline: network hour mean"],
                  ];
                  return (
                    <>
                      <div className="grid gap-3 md:grid-cols-4">
                        <Stat label="Training rows (sampled)" value={fmtNum(model.trainingRows)} />
                        <Stat label="Service days" value={fmtNum(Number(split.totalDays ?? 0))} hint={`Train ${split.trainDays ?? "-"} · Validation ${split.validationDays ?? "-"} · Test ${split.testDays ?? "-"}`} />
                        <Stat label="Test MAE" value={fmtNum(test.model?.mae ?? null, 3)} hint="Passengers per route-hour" />
                        <Stat label="Test R²" value={fmtNum(test.model?.r2 ?? null, 3)} hint={`RMSE ${fmtNum(test.model?.rmse ?? null, 3)}`} />
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[640px] text-left text-sm">
                          <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                            <tr>
                              <th className="py-2.5 pr-4 font-semibold">Model evaluation</th>
                              <th className="py-2.5 pr-4 font-semibold">Validation MAE</th>
                              <th className="py-2.5 pr-4 font-semibold">Test MAE</th>
                              <th className="py-2.5 pr-4 font-semibold">Test RMSE</th>
                              <th className="py-2.5 font-semibold">Test R²</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.map(([k, label]) => (
                              <tr key={k} className="border-b border-slate-100">
                                <td className="py-2.5 pr-4 font-medium text-slate-800">{label}</td>
                                <td className="py-2.5 pr-4">{val[k]?.mae ?? "-"}</td>
                                <td className="py-2.5 pr-4">{test[k]?.mae ?? "-"}</td>
                                <td className="py-2.5 pr-4">{test[k]?.rmse ?? "-"}</td>
                                <td className="py-2.5">{test[k]?.r2 ?? "-"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {model.thresholds ? (
                        <p className="text-xs text-slate-600">
                          Crowd thresholds (passengers per scheduled bus, from training period): Low up to {model.thresholds.p50}, Medium up to {model.thresholds.p75}, High up to {model.thresholds.p90}, Very High above. Based on {fmtNum(model.thresholds.n)} route-hour observations.
                        </p>
                      ) : null}
                      <p className="text-xs text-slate-500">Features: {(model.featureNames ?? []).join(", ")}</p>
                    </>
                  );
                })()
              ) : null}
            </div>
          ) : null}
        </section>

        <section className={`${card} mt-8`} aria-labelledby="verify-heading">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="verify-heading" className="text-xl font-semibold text-forest">Verify data and model</h2>
              <p className="text-sm text-slate-600">Re-hashes stored files, recounts database tables and re-runs the stored model on the test period from raw records.</p>
            </div>
            <button type="button" onClick={runVerify} disabled={verifying} className={btnPrimary}>{verifying ? "Verifying…" : "Run verification"}</button>
          </div>
          {verify ? <pre className="mt-4 max-h-[480px] overflow-auto rounded-xl bg-slate-900 p-4 text-xs leading-relaxed text-slate-100">{JSON.stringify(verify, null, 2)}</pre> : null}
        </section>

        <section className="mt-8 grid gap-4 md:grid-cols-3">
          <div className={card}>
            <p className="text-sm font-semibold text-forest">Data validation rules</p>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">GTFS: required files and columns, service calendar, unknown route/stop/trip references (over 1% fails), invalid times and coordinates. Passenger records: required columns, passenger counts, timestamps and exact duplicates.</p>
          </div>
          <div className={card}>
            <p className="text-sm font-semibold text-forest">Processing rules</p>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">Records are mapped by route short name and by stop name in route order. Unmapped and invalid rows are counted by reason and sampled. Bus-only: only bus routes are loaded, and rail-station-named stops are kept out of user lists.</p>
          </div>
          <div className={card}>
            <p className="text-sm font-semibold text-forest">Technical API</p>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Endpoints are listed at <a href="/api" className="font-semibold text-brand-600">/api</a>. Upload: POST /api/admin/dataset/upload. Status: GET /api/admin/dataset/status. Validate, process and train are background jobs; poll the status endpoints for progress.
            </p>
          </div>
        </section>

        {datasets.length === 0 && !statusData ? <div className="mt-6 flex items-center gap-2 text-sm text-slate-500"><AlertTriangle size={14} aria-hidden="true" /> Loading dataset status…</div> : null}
        <p className="mt-8 flex items-center gap-2 text-xs text-slate-500"><ShieldAlert size={14} aria-hidden="true" /> Admin actions change the database. Confirm before deleting or replacing datasets.</p>
      </div>
    </div>
  );
}
