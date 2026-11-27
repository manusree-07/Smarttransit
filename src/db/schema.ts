import {
  bigint,
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  smallint,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------ */
/* Dataset registry: GTFS timetable, e-ticketing and ETM uploads        */
/* ------------------------------------------------------------------ */
export const datasetImports = pgTable("dataset_imports", {
  id: serial("id").primaryKey(),
  kind: text("kind").notNull(), // gtfs | eticket | etm
  fileType: text("file_type").notNull(), // gtfs_zip | gtfs_file | eticket_file | etm_file
  datasetName: text("dataset_name").notNull(),
  dataOrigin: text("data_origin"),
  city: text("city").notNull().default("Delhi"),
  publisher: text("publisher"),
  sourceUrl: text("source_url"),
  publishedDate: text("published_date"),
  lastUpdatedDate: text("last_updated_date"),
  coverageNote: text("coverage_note"),
  note: text("note"),
  originalFilename: text("original_filename").notNull(),
  storedPath: text("stored_path"),
  fileSize: bigint("file_size", { mode: "number" }).notNull().default(0),
  sha256: text("sha256"),
  // uploaded | validating | validated | validation_failed | processing | processed | processing_failed
  status: text("status").notNull().default("uploaded"),
  stage: text("stage"),
  progress: integer("progress").notNull().default(0),
  recordCount: bigint("record_count", { mode: "number" }).notNull().default(0),
  isActive: boolean("is_active").notNull().default(false),
  preview: jsonb("preview"),
  validation: jsonb("validation"),
  summary: jsonb("summary"),
  errorMessage: text("error_message"),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  validatedAt: timestamp("validated_at", { withTimezone: true }),
  processedAt: timestamp("processed_at", { withTimezone: true }),
});

/* ------------------------------------------------------------------ */
/* Official GTFS bus timetable (bus routes only)                        */
/* ------------------------------------------------------------------ */
export const busStops = pgTable(
  "bus_stops",
  {
    stopId: text("stop_id").primaryKey(),
    stopCode: text("stop_code"),
    name: text("name").notNull(),
    normName: text("norm_name").notNull(),
    lat: doublePrecision("lat").notNull(),
    lon: doublePrecision("lon").notNull(),
  },
  (t) => [index("bus_stops_norm_idx").on(t.normName)],
);

export const busRoutes = pgTable(
  "bus_routes",
  {
    routeId: text("route_id").primaryKey(),
    agencyId: text("agency_id"),
    shortName: text("short_name").notNull(),
    longName: text("long_name"),
    description: text("description"),
    routeType: integer("route_type"),
  },
  (t) => [index("bus_routes_short_idx").on(t.shortName)],
);

export const busTrips = pgTable(
  "bus_trips",
  {
    tripId: text("trip_id").primaryKey(),
    routeId: text("route_id").notNull(),
    serviceId: text("service_id").notNull(),
    headsign: text("headsign"),
    directionId: integer("direction_id"),
    shapeId: text("shape_id"),
    stopCount: integer("stop_count"),
    firstDep: integer("first_dep"),
    lastArr: integer("last_arr"),
  },
  (t) => [index("bus_trips_route_idx").on(t.routeId), index("bus_trips_service_idx").on(t.serviceId)],
);

export const busStopTimes = pgTable(
  "bus_stop_times",
  {
    tripId: text("trip_id").notNull(),
    stopSequence: integer("stop_sequence").notNull(),
    stopId: text("stop_id").notNull(),
    arrSec: integer("arr_sec").notNull(),
    depSec: integer("dep_sec").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tripId, t.stopSequence] }),
    index("bus_stop_times_stop_idx").on(t.stopId, t.depSec),
  ],
);

export const busShapes = pgTable("bus_shapes", {
  shapeId: text("shape_id").primaryKey(),
  points: jsonb("points").notNull(),
  pointCount: integer("point_count").notNull().default(0),
});

export const busCalendars = pgTable("bus_calendars", {
  serviceId: text("service_id").primaryKey(),
  days: text("days").notNull(), // Monday..Sunday as seven 0/1 characters
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
});

export const busCalendarDates = pgTable(
  "bus_calendar_dates",
  {
    serviceId: text("service_id").notNull(),
    date: text("date").notNull(),
    exceptionType: integer("exception_type").notNull(),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.date] })],
);

/* ------------------------------------------------------------------ */
/* Passenger (e-ticketing / ETM) records mapped to GTFS routes & stops  */
/* ------------------------------------------------------------------ */
export const eticketRecords = pgTable(
  "eticket_records",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    datasetId: integer("dataset_id").notNull(),
    routeId: text("route_id").notNull(),
    routeName: text("route_name").notNull(),
    serviceDate: text("service_date").notNull(), // YYYYMMDD in Asia/Kolkata
    hour: smallint("hour").notNull(),
    dow: smallint("dow").notNull(), // 0 = Monday
    boardStopId: text("board_stop_id").notNull(),
    alightStopId: text("alight_stop_id").notNull(),
    boardSeq: integer("board_seq").notNull(),
    alightSeq: integer("alight_seq").notNull(),
    passengers: integer("passengers").notNull(),
    isAc: boolean("is_ac"),
  },
  (t) => [
    index("eticket_dataset_route_hour_idx").on(t.datasetId, t.routeId, t.hour),
    index("eticket_dataset_date_idx").on(t.datasetId, t.serviceDate),
  ],
);

export const eticketExceptions = pgTable(
  "eticket_exceptions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    datasetId: integer("dataset_id").notNull(),
    kind: text("kind").notNull(), // invalid | duplicate | unmapped
    reason: text("reason").notNull(),
    rowNo: integer("row_no").notNull(),
    raw: text("raw").notNull(),
  },
  (t) => [index("eticket_exc_dataset_idx").on(t.datasetId, t.kind)],
);

/* ------------------------------------------------------------------ */
/* Crowd prediction models (Random Forest regression)                   */
/* ------------------------------------------------------------------ */
export const crowdModels = pgTable("crowd_models", {
  id: serial("id").primaryKey(),
  datasetId: integer("dataset_id").notNull(),
  algorithm: text("algorithm").notNull(),
  status: text("status").notNull().default("training"), // training | ready | failed
  stage: text("stage"),
  progress: integer("progress").notNull().default(0),
  isActive: boolean("is_active").notNull().default(false),
  trainingRows: integer("training_rows").notNull().default(0),
  featureNames: jsonb("feature_names"),
  metrics: jsonb("metrics"),
  thresholds: jsonb("thresholds"),
  model: jsonb("model"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  trainedAt: timestamp("trained_at", { withTimezone: true }),
});
