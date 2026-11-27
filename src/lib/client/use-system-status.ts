"use client";

import { useCallback, useEffect, useState } from "react";
import type { SystemStatus } from "@/lib/system-status";
import { apiGet } from "./api";

/**
 * Shared client view of GET /api/status. While loading, `status` is null and pages must show
 * "Checking…" rather than any default message. Polls faster while a job is running.
 */
export function useSystemStatus() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await apiGet<SystemStatus>("/api/status"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Status could not be loaded.");
    }
  }, []);

  const busy =
    status?.model.state === "training" ||
    [status?.gtfs.state, status?.eticket.state, status?.etm.state].some((s) => s === "validating" || s === "processing");

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, busy ? 3000 : 30000);
    return () => clearInterval(t);
  }, [refresh, busy]);

  return { status, error, refresh, loading: status === null && error === null };
}

export const MODEL_LABEL: Record<string, string> = {
  ready: "Ready",
  not_trained: "Not Trained",
  training: "Training",
  failed: "Failed",
};
