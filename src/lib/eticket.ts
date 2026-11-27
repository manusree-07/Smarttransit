import { createReadStream } from "node:fs";

import { open } from "node:fs/promises";

import { once } from "node:events";

import { PassThrough } from "node:stream";

import { Unzip, UnzipInflate } from "fflate";

import readXlsxFile from "read-excel-file/node";

import { eq, sql } from "drizzle-orm";

import { db } from "@/db";

import { eticketExceptions, eticketRecords } from "@/db/schema";

import { CsvStream } from "./csv";

import { normalizeName } from "./util";



export const ETICKET_REQUIRED_COLUMNS = ["route", "start_stop_name", "end_stop_name", "created_at", "passenger_count"];

export const ETICKET_OPTIONAL_COLUMNS = ["amount", "vehicle_number", "ticket_type_id", "is_ac"];

const SAMPLE_LIMIT = 500;

const FLUSH_SIZE = 2000;



type Progress = (stage: string, pct: number) => Promise<void>;



async function isZipFile(path: string): Promise<boolean> {

  const fh = await open(path, "r");

  try {

    const b = Buffer.alloc(2);

    await fh.read(b, 0, 2, 0);

    return b[0] === 0x50 && b[1] === 0x4b;

  } finally {

    await fh.close();

  }

}



/** Streams the first CSV entry of a ZIP archive, skipping macOS resource forks. */

async function* zipCsvChunks(path: string): AsyncGenerator<Uint8Array> {

  const out = new PassThrough();

  let matched = false;

  const unzip = new Unzip((file) => {

    if (matched) return;

    const name = file.name.toLowerCase();

    if (!name.endsWith(".csv") || name.startsWith("__macosx") || name.includes("/__macosx/")) return;

    matched = true;

    file.ondata = (err, data, final) => {

      if (err) {

        out.destroy(err);

        return;

      }

      out.write(data);

      if (final) out.end();

    };

    file.start();

  });

  unzip.register(UnzipInflate);

  const feeding = (async () => {

    try {

      for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20 })) {

        unzip.push(chunk as Uint8Array, false);

        if (out.writableLength > 8 * 1024 * 1024 && !out.destroyed) await once(out, "drain");

      }

      unzip.push(new Uint8Array(0), true);

      if (!matched) out.destroy(new Error("The ZIP archive does not contain a CSV file."));

    } catch (err) {

      out.destroy(err as Error);

    }

  })();

  try {

    for await (const chunk of out) yield chunk as Uint8Array;

  } finally {

    await feeding;

  }

}



function cellText(v: unknown): string {

  if (v === null || v === undefined) return "";

  if (v instanceof Date) return v.toISOString();

  return String(v);

}



/** Yields batches of rows (header row first) from CSV, ZIP-with-CSV or XLSX files. */

export async function* iterateRowBatches(path: string, fileName: string): AsyncGenerator<string[][]> {

  if (fileName.toLowerCase().endsWith(".xlsx")) {

    const result: unknown = await readXlsxFile(path);

    const first = Array.isArray(result) ? result[0] : undefined;

    const rows: unknown[][] = Array.isArray(first)

      ? (result as unknown[][])

      : (((result as { data?: unknown[][] }[])[0]?.data ?? []) as unknown[][]);

    for (let i = 0; i < rows.length; i += 5000) {

      yield rows.slice(i, i + 5000).map((r) => r.map(cellText));

    }

    return;

  }

  const zipped = await isZipFile(path);

  const decoder = new TextDecoder("utf-8");

  let batch: string[][] = [];

  const csv = new CsvStream((fields) => {

    batch.push(fields);

  });

  const source: AsyncIterable<Uint8Array> = zipped

    ? zipCsvChunks(path)

    : createReadStream(path, { highWaterMark: 1 << 20 });

  for await (const chunk of source) {

    csv.push(decoder.decode(chunk, { stream: true }));

    if (batch.length >= 5000) {

      const out = batch;

      batch = [];

      yield out;

    }

  }

  csv.push(decoder.decode(), true);

  if (batch.length > 0) yield batch;

}



/** Parses timestamps such as "2026-10-28 10:19:18.780611+05:30" into IST date, hour and weekday. */

export function parseIstTimestamp(raw: string): { date: string; hour: number; dow: number } | null {

  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(

    raw.trim(),

  );

  if (!m) return null;

  let tz = m[7] ?? "+05:30";

  if (tz.toUpperCase() === "Z") tz = "+00:00";

  if (!tz.includes(":")) tz = `${tz.slice(0, 3)}:${tz.slice(3)}`;

  const ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? "00"}${tz}`);

  if (Number.isNaN(ms)) return null;

  const ist = new Date(ms + 19800000);

  const date = `${ist.getUTCFullYear()}${String(ist.getUTCMonth() + 1).padStart(2, "0")}${String(ist.getUTCDate()).padStart(2, "0")}`;

  return { date, hour: ist.getUTCHours(), dow: (ist.getUTCDay() + 6) % 7 };

}



/** 53-bit hash of a full row for exact-duplicate detection. */

function hashRow(fields: string[]): number {

  let h1 = 0x811c9dc5;

  let h2 = 5381;

  const s = fields.join("\u001f");

  for (let i = 0; i < s.length; i++) {

    const c = s.charCodeAt(i);

    h1 ^= c;

    h1 = Math.imul(h1, 16777619);

    h2 = (Math.imul(h2, 33) + c) | 0;

  }

  return (h1 >>> 0) * 2097152 + ((h2 >>> 0) & 0x1fffff);

}



type CheckResult =

  | { status: "invalid"; reason: string }

  | { status: "duplicate"; reason: string }

  | {

      status: "valid";

      route: string;

      start: string;

      end: string;

      pax: number;

      date: string;

      hour: number;

      dow: number;

      isAc: boolean | null;

    };



class RowChecker {

  readonly idx: Record<string, number> = {};

  readonly missing: Record<string, number> = {};

  private readonly seen = new Set<number>();



  constructor(header: string[]) {

    header.forEach((h, i) => {

      const key = h.trim().toLowerCase();

      if (this.idx[key] === undefined) this.idx[key] = i;

    });

  }



  missingColumns(): string[] {

    return ETICKET_REQUIRED_COLUMNS.filter((c) => this.idx[c] === undefined);

  }



  get(fields: string[], name: string): string {

    const i = this.idx[name];

    if (i === undefined) return "";

    return (fields[i] ?? "").trim();

  }



  check(fields: string[]): CheckResult {

    for (const name of [...ETICKET_REQUIRED_COLUMNS, ...ETICKET_OPTIONAL_COLUMNS]) {

      if (this.idx[name] !== undefined && this.get(fields, name) === "") {

        this.missing[name] = (this.missing[name] ?? 0) + 1;

      }

    }

    const route = this.get(fields, "route");

    const start = this.get(fields, "start_stop_name");

    const end = this.get(fields, "end_stop_name");

    const pax = this.get(fields, "passenger_count");

    const ts = parseIstTimestamp(this.get(fields, "created_at"));

    let reason: string | null = null;

    if (!route) reason = "route_missing";

    else if (!start) reason = "start_stop_missing";

    else if (!end) reason = "end_stop_missing";

    else if (!/^\d+$/.test(pax) || Number(pax) < 1 || Number(pax) > 500) reason = "passenger_count_invalid";

    else if (!ts) reason = "created_at_invalid";

    if (reason !== null || ts === null) return { status: "invalid", reason: reason ?? "created_at_invalid" };

    const key = hashRow(fields);

    if (this.seen.has(key)) return { status: "duplicate", reason: "identical_row" };

    this.seen.add(key);

    const acRaw = this.get(fields, "is_ac").toLowerCase();

    const isAc = acRaw === "true" || acRaw === "1" ? true : acRaw === "false" || acRaw === "0" ? false : null;

    return { status: "valid", route, start, end, pax: Number(pax), date: ts.date, hour: ts.hour, dow: ts.dow, isAc };

  }

}



type MapResult =
  | {
      ok: true;
      routeId: string;
      routeName: string;
      boardStopId: string;
      alightStopId: string;
      boardSeq: number;
      alightSeq: number;
    }
  | { ok: false; reason: string };

type Pattern = { routeId: string; routeName: string; stops: string[]; names: string[] };

/**
 * A small set of known ticketing labels that differ from the GTFS display name.
 * These aliases are only considered inside the requested route's own patterns.
 */
const STOP_NAME_ALIASES: Record<string, string[]> = {
  "babar pur extn": ["mauj pur babar pur metro station babarpur ext"],
};

function stopNameMatches(ticketName: string, gtfsName: string): boolean {
  if (!ticketName || !gtfsName) return false;
  if (ticketName === gtfsName) return true;

  // Ticket labels sometimes omit a clarifying road/area suffix, e.g.
  // "Ice Factory" vs "Ice Factory (Rani Jhansi Road)".
  // Require at least two words to avoid overly broad one-word matches.
  const words = ticketName.split(" ").filter(Boolean);
  if (words.length >= 2 && gtfsName.startsWith(`${ticketName} `)) return true;

  return (STOP_NAME_ALIASES[ticketName] ?? []).includes(gtfsName);
}

/** Maps e-ticket route + stop names onto GTFS route patterns (direction-aware). */
export class StopMapper {
  private byRoute = new Map<string, Pattern[]>();
  private cache = new Map<string, MapResult>();

  static async load(): Promise<StopMapper> {
    const m = new StopMapper();
    const routes = await db.execute<{ route_id: string; short_name: string }>(
      sql`SELECT route_id, short_name FROM bus_routes`,
    );
    const shortById = new Map<string, string>();
    for (const r of routes.rows) shortById.set(r.route_id, r.short_name.trim().toUpperCase());

    const stops = await db.execute<{ stop_id: string; norm_name: string }>(
      sql`SELECT stop_id, norm_name FROM bus_stops`,
    );
    const normById = new Map<string, string>();
    for (const s of stops.rows) normById.set(s.stop_id, s.norm_name);

    const pats = await db.execute<{ route_id: string; seq: string }>(
      sql`SELECT t.route_id, string_agg(st.stop_id, ',' ORDER BY st.stop_sequence) AS seq
          FROM bus_trips t JOIN bus_stop_times st ON st.trip_id = t.trip_id
          GROUP BY t.trip_id, t.route_id`,
    );

    // Keep every distinct pattern. Limiting a route to six patterns can discard
    // valid stop orders used by other trips on the same route.
    const seen = new Set<string>();
    for (const p of pats.rows) {
      const short = shortById.get(p.route_id);
      if (!short || !p.seq) continue;
      const key = `${p.route_id}#${p.seq}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const stopIds = p.seq.split(",");
      const list = m.byRoute.get(short) ?? [];
      list.push({
        routeId: p.route_id,
        routeName: short,
        stops: stopIds,
        names: stopIds.map((id) => normById.get(id) ?? ""),
      });
      m.byRoute.set(short, list);
    }
    return m;
  }

  get routeCount(): number {
    return this.byRoute.size;
  }

  map(routeName: string, start: string, end: string): MapResult {
    const short = routeName.trim().toUpperCase();
    const sn = normalizeName(start);
    const en = normalizeName(end);
    const key = `${short}|${sn}|${en}`;
    const hit = this.cache.get(key);
    if (hit) return hit;

    const exact = this.findOnRoute(short, sn, en);
    let result = exact;

    // Some ticketing route labels use the opposite UP/DOWN suffix from GTFS.
    // Only use the opposite direction when the exact direction has no valid
    // ordered match AND the opposite GTFS route contains both stops in order.
    const opposite = this.oppositeDirection(short);
    if (!exact.ok && opposite) {
      const alternate = this.findOnRoute(opposite, sn, en);
      if (alternate.ok) result = alternate;
    }

    if (this.cache.size > 300000) this.cache.clear();
    this.cache.set(key, result);
    return result;
  }

  private oppositeDirection(short: string): string | null {
    if (short.endsWith("UP")) return `${short.slice(0, -2)}DOWN`;
    if (short.endsWith("DOWN")) return `${short.slice(0, -4)}UP`;
    return null;
  }

  private findOnRoute(short: string, sn: string, en: string): MapResult {
    const pats = this.byRoute.get(short);
    if (!pats || pats.length === 0) return { ok: false, reason: "route_not_in_gtfs" };

    let startFound = false;
    for (const p of pats) {
      for (let i = 0; i < p.names.length; i++) {
        if (!stopNameMatches(sn, p.names[i])) continue;
        startFound = true;
        for (let j = i + 1; j < p.names.length; j++) {
          if (!stopNameMatches(en, p.names[j])) continue;
          return {
            ok: true,
            routeId: p.routeId,
            routeName: p.routeName,
            boardStopId: p.stops[i],
            alightStopId: p.stops[j],
            // These are one-based positions within the selected trip pattern.
            // They preserve the ordering expected by the existing crowd logic.
            boardSeq: i + 1,
            alightSeq: j + 1,
          };
        }
      }
    }

    if (!startFound) return { ok: false, reason: "start_stop_not_on_route" };
    const endOnRoute = pats.some((p) => p.names.some((name) => stopNameMatches(en, name)));
    return { ok: false, reason: endOnRoute ? "stop_order_invalid" : "end_stop_not_on_route" };
  }
}

export type PassMode = "validate" | "process";



export type PassSummary = {

  mode: PassMode;

  columns: string[];

  missingRequiredColumns: string[];

  totalRows: number;

  validRows: number;

  invalidRows: number;

  duplicateRows: number;

  mappedRows: number;

  unmappedRows: number;

  routeMatchedRows: number;

  passengersTotal: number;

  passengersMapped: number;

  invalidReasons: Record<string, number>;

  unmappedReasons: Record<string, number>;

  unmappedRoutes: { name: string; rows: number }[];

  routesInData: number;

  mappedRoutes: number;

  gtfsRouteCount: number;

  missingValues: Record<string, number>;

  hourly: number[];

  dow: number[];

  daily: { date: string; passengers: number }[];

  topRoutes: { routeId: string; routeName: string; passengers: number; records: number }[];

  dateRange: { from: string; to: string } | null;

  acShare: { ac: number; nonAc: number; unknown: number };

  durationMs: number;

};



/**

 * Streams a passenger-records file. In "validate" mode it checks structure, quality and

 * route coverage. In "process" mode it also maps every valid record to GTFS routes/stops and

 * stores mapped records; invalid, duplicate and unmapped rows are counted and sampled.

 */

export async function runEticketPass(opts: {

  path: string;

  fileName: string;

  datasetId: number;

  mode: PassMode;

  progress: Progress;

}): Promise<PassSummary> {

  const started = Date.now();

  const mapper = opts.mode === "process" ? await StopMapper.load() : null;

  const gtfsNames = new Set(

    (await db.execute<{ short_name: string }>(sql`SELECT DISTINCT short_name FROM bus_routes`)).rows.map((r) =>

      r.short_name.trim().toUpperCase(),

    ),

  );

  if (opts.mode === "process") {

    await db.delete(eticketRecords).where(eq(eticketRecords.datasetId, opts.datasetId));

    await db.delete(eticketExceptions).where(eq(eticketExceptions.datasetId, opts.datasetId));

  }



  let checker: RowChecker | null = null;

  let columns: string[] = [];

  let missingRequired: string[] = [];

  let lineNo = 1;

  let total = 0;

  let valid = 0;

  let invalid = 0;

  let dups = 0;

  let mapped = 0;

  let unmapped = 0;

  let routeMatched = 0;

  let paxTotal = 0;

  let paxMapped = 0;

  const invalidReasons: Record<string, number> = {};

  const unmappedReasons: Record<string, number> = {};

  const unmappedRouteCounts = new Map<string, number>();

  const routesInData = new Set<string>();

  const hourly = new Array<number>(24).fill(0);

  const dow = new Array<number>(7).fill(0);

  const daily = new Map<string, number>();

  const routeTotals = new Map<string, { routeId: string; routeName: string; passengers: number; records: number }>();

  const ac = { ac: 0, nonAc: 0, unknown: 0 };

  let dateMin = "";

  let dateMax = "";

  let recBuf: (typeof eticketRecords.$inferInsert)[] = [];

  let excBuf: (typeof eticketExceptions.$inferInsert)[] = [];

  const excCounts = { invalid: 0, duplicate: 0, unmapped: 0 };



  const flushRecords = async () => {

    if (recBuf.length === 0) return;

    const pending = recBuf;

    recBuf = [];

    // Keep each statement well below the Postgres bind-parameter limit.

    for (let i = 0; i < pending.length; i += FLUSH_SIZE) {

      await db.insert(eticketRecords).values(pending.slice(i, i + FLUSH_SIZE));

    }

  };

  const flushExceptions = async () => {

    if (excBuf.length > 0) {

      await db.insert(eticketExceptions).values(excBuf);

      excBuf = [];

    }

  };

  const sample = (kind: "invalid" | "duplicate" | "unmapped", reason: string, row: number, fields: string[]) => {

    if (excCounts[kind] >= SAMPLE_LIMIT) return;

    excCounts[kind]++;

    excBuf.push({ datasetId: opts.datasetId, kind, reason, rowNo: row, raw: fields.join(" | ").slice(0, 600) });

  };



  await opts.progress("Reading file", 2);

  for await (const batch of iterateRowBatches(opts.path, opts.fileName)) {

    let startIdx = 0;

    if (checker === null) {

      const header = batch[0] ?? [];

      columns = header.map((h) => h.trim().toLowerCase());

      checker = new RowChecker(columns);

      missingRequired = checker.missingColumns();

      if (missingRequired.length > 0) break;

      startIdx = 1;

      lineNo = 1;

    }

    for (let k = startIdx; k < batch.length; k++) {

      const fields = batch[k];

      lineNo++;

      if (fields.length === 1 && fields[0].trim() === "") continue;

      total++;

      const res = checker.check(fields);

      if (res.status === "invalid") {

        invalid++;

        invalidReasons[res.reason] = (invalidReasons[res.reason] ?? 0) + 1;

        sample("invalid", res.reason, lineNo, fields);

        continue;

      }

      if (res.status === "duplicate") {

        dups++;

        sample("duplicate", res.reason, lineNo, fields);

        continue;

      }

      valid++;

      paxTotal += res.pax;

      const routeUpper = res.route.toUpperCase();

      routesInData.add(routeUpper);

      if (res.isAc === true) ac.ac++;

      else if (res.isAc === false) ac.nonAc++;

      else ac.unknown++;

      if (!dateMin || res.date < dateMin) dateMin = res.date;

      if (!dateMax || res.date > dateMax) dateMax = res.date;



      if (mapper === null) {

        if (gtfsNames.has(routeUpper)) routeMatched++;

        else unmappedRouteCounts.set(res.route, (unmappedRouteCounts.get(res.route) ?? 0) + 1);

        continue;

      }

      const m = mapper.map(res.route, res.start, res.end);

      if (!m.ok) {

        unmapped++;

        unmappedReasons[m.reason] = (unmappedReasons[m.reason] ?? 0) + 1;

        unmappedRouteCounts.set(res.route, (unmappedRouteCounts.get(res.route) ?? 0) + 1);

        sample("unmapped", m.reason, lineNo, fields);

        continue;

      }

      mapped++;

      routeMatched++;

      paxMapped += res.pax;

      hourly[res.hour] += res.pax;

      dow[res.dow] += res.pax;

      daily.set(res.date, (daily.get(res.date) ?? 0) + res.pax);

      const rt = routeTotals.get(m.routeId) ?? { routeId: m.routeId, routeName: m.routeName, passengers: 0, records: 0 };

      rt.passengers += res.pax;

      rt.records += 1;

      routeTotals.set(m.routeId, rt);

      recBuf.push({

        datasetId: opts.datasetId,

        routeId: m.routeId,

        routeName: m.routeName,

        serviceDate: res.date,

        hour: res.hour,

        dow: res.dow,

        boardStopId: m.boardStopId,

        alightStopId: m.alightStopId,

        boardSeq: m.boardSeq,

        alightSeq: m.alightSeq,

        passengers: res.pax,

        isAc: res.isAc,

      });

      if (recBuf.length >= FLUSH_SIZE) await flushRecords();

    }

    if (excBuf.length >= 500) await flushExceptions();

    await opts.progress(

      `Processed ${total.toLocaleString()} rows`,

      Math.min(92, 3 + Math.floor(total / 30000)),

    );

  }



  if (checker === null) throw new Error("The file is empty.");

  if (missingRequired.length === 0) {

    await flushRecords();

    await flushExceptions();

  }

  await opts.progress("Summarising results", 95);



  const topRoutes = [...routeTotals.values()].sort((a, b) => b.passengers - a.passengers).slice(0, 30);

  const unmappedRoutes = [...unmappedRouteCounts.entries()]

    .sort((a, b) => b[1] - a[1])

    .slice(0, 30)

    .map(([name, rows]) => ({ name, rows }));

  return {

    mode: opts.mode,

    columns,

    missingRequiredColumns: missingRequired,

    totalRows: total,

    validRows: valid,

    invalidRows: invalid,

    duplicateRows: dups,

    mappedRows: mapped,

    unmappedRows: unmapped,

    routeMatchedRows: routeMatched,

    passengersTotal: paxTotal,

    passengersMapped: paxMapped,

    invalidReasons,

    unmappedReasons,

    unmappedRoutes,

    routesInData: routesInData.size,

    mappedRoutes: routeTotals.size,

    gtfsRouteCount: gtfsNames.size,

    missingValues: checker.missing,

    hourly,

    dow,

    daily: [...daily.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, passengers]) => ({ date, passengers })),

    topRoutes,

    dateRange: dateMin ? { from: dateMin, to: dateMax } : null,

    acShare: ac,

    durationMs: Date.now() - started,

  };

}



/** Quick preview: header plus the first rows of a passenger-records file. */

export async function previewPassengerFile(path: string, fileName: string): Promise<{ columns: string[]; rows: string[][] }> {

  for await (const batch of iterateRowBatches(path, fileName)) {

    const header = (batch[0] ?? []).map((h) => h.trim());

    return { columns: header, rows: batch.slice(1, 9) };

  }

  return { columns: [], rows: [] };

}
