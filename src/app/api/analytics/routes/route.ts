import { sql } from "drizzle-orm";
import { db } from "@/db";
import { fail, intParam, ok } from "@/lib/http";
import { resolvePassengerDataset } from "@/lib/status";
import { compactDate, isValidDate } from "@/lib/util";

export const dynamic = "force-dynamic";

const PEAK_HOURS = [8, 9, 10, 17, 18, 19, 20];

export async function GET(request: Request) {
  const url = new URL(request.url);
  const idParam = url.searchParams.get("datasetId");
  const date = url.searchParams.get("date");
  const period = url.searchParams.get("period") ?? "all";
  const limit = intParam(url.searchParams.get("limit"), 25, 1, 200);
  if (date && !isValidDate(date)) return fail("Date must be YYYY-MM-DD.", 400);
  if (!["all", "peak", "offpeak"].includes(period)) return fail("period must be all, peak or offpeak.", 400);

  const ds = await resolvePassengerDataset(idParam ? Number(idParam) : null);
  if (!ds) return ok({ available: false, message: "E-ticketing dataset not uploaded or not processed yet.", routes: [] });

  const dateFilter = date ? sql`AND e.service_date = ${compactDate(date)}` : sql``;
  const periodFilter =
    period === "peak"
      ? sql`AND e.hour IN (${sql.join(PEAK_HOURS.map((h) => sql`${h}`), sql`, `)})`
      : period === "offpeak"
        ? sql`AND e.hour NOT IN (${sql.join(PEAK_HOURS.map((h) => sql`${h}`), sql`, `)})`
        : sql``;

  const rows = await db.execute<{
    route_id: string;
    route_name: string;
    pax: string;
    recs: number;
    short_name: string | null;
    long_name: string | null;
    description: string | null;
  }>(
    sql`SELECT e.route_id, MAX(e.route_name) AS route_name, SUM(e.passengers)::bigint AS pax, COUNT(*)::int AS recs,
               r.short_name, r.long_name, r.description
        FROM eticket_records e
        LEFT JOIN bus_routes r ON r.route_id = e.route_id
        WHERE e.dataset_id = ${ds.id} ${dateFilter} ${periodFilter}
        GROUP BY e.route_id, r.short_name, r.long_name, r.description
        ORDER BY pax DESC
        LIMIT ${limit}`,
  );
  const totals = await db.execute<{ routes: number; pax: string; recs: number }>(
    sql`SELECT COUNT(DISTINCT e.route_id)::int AS routes, COALESCE(SUM(e.passengers),0)::bigint AS pax, COUNT(*)::int AS recs
        FROM eticket_records e WHERE e.dataset_id = ${ds.id} ${dateFilter} ${periodFilter}`,
  );
  const t = totals.rows[0];
  const totalPax = Number(t?.pax ?? 0);
  return ok({
    available: true,
    dataset: { id: ds.id, name: ds.datasetName },
    filters: { date: date ?? null, period },
    totals: { routesWithRecords: t?.routes ?? 0, passengers: totalPax, records: t?.recs ?? 0 },
    routes: rows.rows.map((r, i) => ({
      rank: i + 1,
      routeId: r.route_id,
      routeName: r.short_name ?? r.route_name,
      description: r.description ?? r.long_name ?? null,
      passengers: Number(r.pax),
      records: r.recs,
      shareOfTotal: totalPax > 0 ? Number((Number(r.pax) / totalPax).toFixed(4)) : 0,
    })),
  });
}
