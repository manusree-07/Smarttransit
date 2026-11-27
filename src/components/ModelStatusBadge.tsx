"use client";

import type { SystemStatus } from "@/lib/system-status";
import { MODEL_LABEL } from "@/lib/client/use-system-status";

const CLS: Record<string, string> = {
  ready: "bg-brand-50 text-brand-600 ring-1 ring-brand/20",
  not_trained: "bg-slate-100 text-slate-700",
  training: "bg-indigo-100 text-indigo-800",
  failed: "bg-red-100 text-red-800",
};

/** Model status pill rendered from the shared /api/status response only. */
export function ModelStatusBadge({ status, error }: { status: SystemStatus | null; error?: string | null }) {
  if (error) return <span className="inline-flex rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-800">Status unavailable</span>;
  if (!status) return <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-500">Checking…</span>;
  const s = status.model.state;
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${CLS[s]}`} title={status.model.reason ?? undefined}>
      Crowd model: {MODEL_LABEL[s]}
    </span>
  );
}
