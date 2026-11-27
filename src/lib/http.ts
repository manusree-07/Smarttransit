/** HTTP helpers for route handlers (server only). */

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export function ok(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { ...CORS_HEADERS, "Cache-Control": "no-store" },
  });
}

export function fail(message: string, status = 400, details?: unknown): Response {
  return Response.json(
    { error: message, details: details ?? null },
    { status, headers: CORS_HEADERS },
  );
}

export function optionsResponse(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/** Builds a Postgres array literal (passed as a single text parameter). */
export function pgArr(values: readonly (string | number)[]): string {
  return `{${values
    .map((v) =>
      typeof v === "number" ? String(v) : `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`,
    )
    .join(",")}}`;
}

export function intParam(value: string | null, fallback: number, min: number, max: number): number {
  const n = value === null ? Number.NaN : Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function latLonParam(value: string | null): { lat: number; lon: number } | null {
  if (!value) return null;
  const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(value.trim());
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

/** Journey endpoint parameter: "stop:<stopId>" or "geo:<lat>,<lon>". */
export function endpointParam(value: string | null): { stopId?: string; point?: { lat: number; lon: number } } | null {
  if (!value) return null;
  if (value.startsWith("stop:")) {
    const id = value.slice(5).trim();
    return id ? { stopId: id } : null;
  }
  if (value.startsWith("geo:")) {
    const p = latLonParam(value.slice(4));
    return p ? { point: p } : null;
  }
  return null;
}
