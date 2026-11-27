import { sql } from "drizzle-orm";
import { db } from "@/db";
import { fail, ok } from "@/lib/http";
import { resolvePassengerDataset } from "@/lib/status";
import { isPeakHour, PEAK_LABEL } from "@/lib/crowd-levels";
import { compactDate, isValidDate } from "@/lib/util";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const idParam = url.searchParams.get("datasetId");
  const date = url.searchParams.get("date");
  const routeId = url.searchParams.get("routeId");
  if (date && !isValidDate(date)) return fail("Date must be YYYY-MM-DD.", 400);

  const ds = await resolvePassengerDataset(idParam ? Number(idParam) : null);
  if (!ds) {
    return ok({
      available: false,
      message: "E-ticketing dataset not uploaded or not processed yet.",
      hourly: [],
    });
  }
  const dateFilter = date ? sql`AND service_date = ${compactDate(date)}` : sql``;
  const routeFilter = routeId ? sql`AND route_id = ${routeId}` : sql``;

  const hourRows = await db.execute<{ hour: number; pax: string; recs: number }>(
    sql`SELECT hour, SUM(passengers)::bigint AS pax, COUNT(*)::int AS recs
        FROM eticket_records WHERE dataset_id = ${ds.id} ${dateFilter} ${routeFilter}
        GROUP BY hour ORDER BY hour`,
  );
  const byHour = new Map<number, { pax: number; recs: number }>();
  for (const r of hourRows.rows) byHour.set(Number(r.hour), { pax: Number(r.pax), recs: Number(r.recs) });
  const hourly = Array.from({ length: 24 }, (_, h) => ({
    hour: h,
    label: `${String(h).padStart(2, "0")}:00`,
    passengers: byHour.get(h)?.pax ?? 0,
    records: byHour.get(h)?.recs ?? 0,
    peak: isPeakHour(h),
  }));
  const peakHours = hourly.filter((h) => h.peak);
  const offHours = hourly.filter((h) => !h.peak);
  const peakTotal = peakHours.reduce((s, h) => s + h.passengers, 0);
  const offTotal = offHours.reduce((s, h) => s + h.passengers, 0);
  const total = peakTotal + offTotal;

  const dailyRows = await db.execute<{ service_date: string; pax: string; recs: number }>(
    sql`SELECT service_date, SUM(passengers)::bigint AS pax, COUNT(*)::int AS recs
        FROM eticket_records WHERE dataset_id = ${ds.id} ${routeFilter}
        GROUP BY service_date ORDER BY service_date`,
  );
  const daily = dailyRows.rows.map((d) => ({
    date: `${d.service_date.slice(0, 4)}-${d.service_date.slice(4, 6)}-${d.service_date.slice(6, 8)}`,
    passengers: Number(d.pax),
    records: Number(d.recs),
  }));

  return ok({
    available: true,
    dataset: { id: ds.id, name: ds.datasetName },
    filters: { date: date ?? null, routeId: routeId ?? null },
    hourly,
    daily,
    peak: {
      periods: PEAK_LABEL,
      passengers: peakTotal,
      share: total > 0 ? Number((peakTotal / total).toFixed(4)) : 0,
      averagePerHour: Number((peakTotal / Math.max(1, peakHours.length)).toFixed(1)),
    },
    offPeak: {
      passengers: offTotal,
      share: total > 0 ? Number((offTotal / total).toFixed(4)) : 0,
      averagePerHour: Number((offTotal / Math.max(1, offHours.length)).toFixed(1)),
    },
    busiestHour: hourly.reduce((best, h) => (h.passengers > best.passengers ? h : best), hourly[0]),
    totalPassengers: total,
  });
}
