import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, XCircle } from "lucide-react";

export const container = "mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-8";
export const card = "rounded-2xl bg-white p-5 shadow-[0_6px_24px_rgba(15,61,46,0.08)] ring-1 ring-black/5";
export const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-brand px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand/30 disabled:cursor-not-allowed disabled:opacity-50";
export const btnSecondary =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-forest ring-1 ring-forest/15 transition hover:bg-forest/5 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand/20 disabled:cursor-not-allowed disabled:opacity-50";
export const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-[15px] text-ink outline-none transition placeholder:text-slate-400 focus:border-brand focus:ring-4 focus:ring-brand/15";
export const labelCls = "mb-1.5 block text-sm font-medium text-slate-700";

export function PageHeader({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="animate-fade-up flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div className="max-w-3xl">
        {eyebrow ? (
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-600">{eyebrow}</p>
        ) : null}
        <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-forest sm:text-4xl">{title}</h1>
        {description ? <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{description}</p> : null}
      </div>
      {children ? <div className="shrink-0">{children}</div> : null}
    </div>
  );
}

export function Notice({
  tone = "info",
  children,
}: {
  tone?: "info" | "warn" | "error" | "success";
  children: ReactNode;
}) {
  const styles = {
    info: "bg-sky-50 text-sky-900 ring-sky-200",
    warn: "bg-amber-50 text-amber-900 ring-amber-200",
    error: "bg-red-50 text-red-800 ring-red-200",
    success: "bg-emerald-50 text-emerald-900 ring-emerald-200",
  } as const;
  const icons = {
    info: <Info size={18} className="mt-0.5 shrink-0" />,
    warn: <AlertTriangle size={18} className="mt-0.5 shrink-0" />,
    error: <XCircle size={18} className="mt-0.5 shrink-0" />,
    success: <CheckCircle2 size={18} className="mt-0.5 shrink-0" />,
  } as const;
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`flex gap-3 rounded-xl px-4 py-3 text-sm ring-1 ${styles[tone]}`}>
      {icons[tone]}
      <div className="leading-relaxed">{children}</div>
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-slate-600">
      <Loader2 size={16} className="animate-spin" />
      {label ?? "Loading"}
    </span>
  );
}

export function Skeleton({ className = "h-24" }: { className?: string }) {
  return <div className={`skeleton rounded-2xl ${className}`} aria-hidden="true" />;
}

const DATASET_STATUS: Record<string, { label: string; cls: string }> = {
  not_uploaded: { label: "Not Uploaded", cls: "bg-slate-100 text-slate-700" },
  checking: { label: "Checking…", cls: "bg-slate-100 text-slate-500" },
  not_trained: { label: "Not Trained", cls: "bg-slate-100 text-slate-700" },
  uploaded: { label: "Uploaded", cls: "bg-sky-100 text-sky-800" },
  validating: { label: "Validating", cls: "bg-indigo-100 text-indigo-800" },
  validated: { label: "Validated", cls: "bg-emerald-100 text-emerald-800" },
  validation_failed: { label: "Validation Failed", cls: "bg-red-100 text-red-800" },
  processing: { label: "Processing", cls: "bg-indigo-100 text-indigo-800" },
  processed: { label: "Processed", cls: "bg-brand-50 text-brand-600 ring-1 ring-brand/20" },
  processing_failed: { label: "Processing Failed", cls: "bg-red-100 text-red-800" },
  ready: { label: "Ready", cls: "bg-brand-50 text-brand-600 ring-1 ring-brand/20" },
  training: { label: "Training", cls: "bg-indigo-100 text-indigo-800" },
  failed: { label: "Failed", cls: "bg-red-100 text-red-800" },
};

export function StatusPill({ status }: { status: string }) {
  const s = DATASET_STATUS[status] ?? { label: status, cls: "bg-slate-100 text-slate-700" };
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${s.cls}`}>{s.label}</span>;
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className={card}>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-bold tracking-tight text-forest">{value}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 px-6 py-10 text-center">
      <p className="text-base font-semibold text-forest">{title}</p>
      {children ? <div className="mt-2 text-sm text-slate-600">{children}</div> : null}
    </div>
  );
}

export function fmtNum(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "-";
  return n.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}
