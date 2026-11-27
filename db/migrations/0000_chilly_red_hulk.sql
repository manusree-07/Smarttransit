CREATE TABLE "bus_calendar_dates" (
	"service_id" text NOT NULL,
	"date" text NOT NULL,
	"exception_type" integer NOT NULL,
	CONSTRAINT "bus_calendar_dates_service_id_date_pk" PRIMARY KEY("service_id","date")
);
--> statement-breakpoint
CREATE TABLE "bus_calendars" (
	"service_id" text PRIMARY KEY NOT NULL,
	"days" text NOT NULL,
	"start_date" text NOT NULL,
	"end_date" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bus_routes" (
	"route_id" text PRIMARY KEY NOT NULL,
	"agency_id" text,
	"short_name" text NOT NULL,
	"long_name" text,
	"description" text,
	"route_type" integer
);
--> statement-breakpoint
CREATE TABLE "bus_shapes" (
	"shape_id" text PRIMARY KEY NOT NULL,
	"points" jsonb NOT NULL,
	"point_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bus_stop_times" (
	"trip_id" text NOT NULL,
	"stop_sequence" integer NOT NULL,
	"stop_id" text NOT NULL,
	"arr_sec" integer NOT NULL,
	"dep_sec" integer NOT NULL,
	CONSTRAINT "bus_stop_times_trip_id_stop_sequence_pk" PRIMARY KEY("trip_id","stop_sequence")
);
--> statement-breakpoint
CREATE TABLE "bus_stops" (
	"stop_id" text PRIMARY KEY NOT NULL,
	"stop_code" text,
	"name" text NOT NULL,
	"norm_name" text NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bus_trips" (
	"trip_id" text PRIMARY KEY NOT NULL,
	"route_id" text NOT NULL,
	"service_id" text NOT NULL,
	"headsign" text,
	"direction_id" integer,
	"shape_id" text,
	"stop_count" integer,
	"first_dep" integer,
	"last_arr" integer
);
--> statement-breakpoint
CREATE TABLE "crowd_models" (
	"id" serial PRIMARY KEY NOT NULL,
	"dataset_id" integer NOT NULL,
	"algorithm" text NOT NULL,
	"status" text DEFAULT 'training' NOT NULL,
	"stage" text,
	"progress" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT false NOT NULL,
	"training_rows" integer DEFAULT 0 NOT NULL,
	"feature_names" jsonb,
	"metrics" jsonb,
	"thresholds" jsonb,
	"model" jsonb,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"trained_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "dataset_imports" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"file_type" text NOT NULL,
	"dataset_name" text NOT NULL,
	"data_origin" text,
	"city" text DEFAULT 'Delhi' NOT NULL,
	"publisher" text,
	"source_url" text,
	"published_date" text,
	"last_updated_date" text,
	"coverage_note" text,
	"note" text,
	"original_filename" text NOT NULL,
	"stored_path" text,
	"file_size" bigint DEFAULT 0 NOT NULL,
	"sha256" text,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"stage" text,
	"progress" integer DEFAULT 0 NOT NULL,
	"record_count" bigint DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT false NOT NULL,
	"preview" jsonb,
	"validation" jsonb,
	"summary" jsonb,
	"error_message" text,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"validated_at" timestamp with time zone,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "eticket_exceptions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"dataset_id" integer NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"row_no" integer NOT NULL,
	"raw" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eticket_records" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"dataset_id" integer NOT NULL,
	"route_id" text NOT NULL,
	"route_name" text NOT NULL,
	"service_date" text NOT NULL,
	"hour" smallint NOT NULL,
	"dow" smallint NOT NULL,
	"board_stop_id" text NOT NULL,
	"alight_stop_id" text NOT NULL,
	"board_seq" integer NOT NULL,
	"alight_seq" integer NOT NULL,
	"passengers" integer NOT NULL,
	"is_ac" boolean
);
--> statement-breakpoint
CREATE INDEX "bus_routes_short_idx" ON "bus_routes" USING btree ("short_name");--> statement-breakpoint
CREATE INDEX "bus_stop_times_stop_idx" ON "bus_stop_times" USING btree ("stop_id","dep_sec");--> statement-breakpoint
CREATE INDEX "bus_stops_norm_idx" ON "bus_stops" USING btree ("norm_name");--> statement-breakpoint
CREATE INDEX "bus_trips_route_idx" ON "bus_trips" USING btree ("route_id");--> statement-breakpoint
CREATE INDEX "bus_trips_service_idx" ON "bus_trips" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX "eticket_exc_dataset_idx" ON "eticket_exceptions" USING btree ("dataset_id","kind");--> statement-breakpoint
CREATE INDEX "eticket_dataset_route_hour_idx" ON "eticket_records" USING btree ("dataset_id","route_id","hour");--> statement-breakpoint
CREATE INDEX "eticket_dataset_date_idx" ON "eticket_records" USING btree ("dataset_id","service_date");