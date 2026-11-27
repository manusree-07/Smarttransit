# SmartTransit: Crowdedness-Aware Delhi Bus Journey Planner

Documentation for the SmartTransit application. Every number in the "Actual Results" section was produced by the running application against the datasets described below. No accuracy values or ticket counts have been estimated or invented.

## 1. Abstract

SmartTransit is a bus-only journey planner for Delhi. It searches the official Delhi bus GTFS timetable for direct and one-transfer journeys, shows each bus with its schedule, route geometry and an estimated crowd level, and offers comparison, recommendations and demand analytics. Crowd levels come from a Random Forest model trained on processed e-ticketing records from October 2026. The model is evaluated on later days it did not see during training. Crowd levels describe estimated ticket demand, not measured onboard occupancy.

## 2. Introduction

Delhi's bus network carries very large numbers of passengers, but published timetables do not show how full a bus is likely to be. A commuter choosing between a fast connecting journey and a slower direct bus has no comparable comfort information. SmartTransit combines timetable search with an evidence-based demand estimate, presented as a plain-language category.

## 3. Problem Statement

Passenger journey planning for Delhi buses should:

- find every valid bus journey between two locations, direct and connecting, from official schedules;
- show predicted crowd levels per bus, including when no estimate is available;
- allow comparison, recommendation and map-based exploration;
- report passenger demand analytics from real ticketing data.

## 4. Objectives

1. Load every bus stop and route from the official GTFS feed; do not hard-code locations.
2. Implement direct and one-transfer search using stop sequences and service calendars.
3. Use actual GTFS shapes for route geometry and OSRM for walking routes.
4. Build an upload-validate-process-train workflow for GTFS, e-ticketing and ETM datasets.
5. Train, evaluate and deploy a crowd model with a time-aware split and simple baselines.
6. Keep the public site bus-only and free of metro content.

## 5. Existing System

- Delhi Open Transit Data (OTD) publishes static GTFS files behind a download form.
- Transport Stack publishes the Delhi bus static GTFS sample and dataset catalogue. It uses sign-in for full access.
- Timetable apps show schedules without crowd estimates.

## 6. Proposed System

A Next.js (App Router) application with TypeScript route handlers, PostgreSQL via Drizzle ORM, and browser-side React components. The system has three layers:

- **Data layer**: GTFS tables, passenger record tables, exception samples and model store.
- **Service layer**: search engine, mapping engine, crowd model, analytics and background jobs.
- **Presentation layer**: planner, results, map, crowd prediction, analytics, comparison, recommendations, about and admin pages.

## 7. Architecture

```
Browser (React 19, Tailwind, React Leaflet, Recharts)
   │  fetch /api/*
Next.js route handlers (src/app/api)
   ├── journeys/search, buses, stops/search, routes, locations
   ├── crowd/predict, crowd/analytics, analytics/hourly, analytics/routes
   ├── recommendations, compare, map/route, map/vehicles, geocode/reverse
   └── admin/dataset/{upload,status,validate,process}, admin/model/{train,status}
Service modules (src/lib)
   gtfs.ts (validate, import)   eticket.ts (stream, validate, map, store)
   journey.ts (search, legs, crowd, ranking)   crowd-model.ts + ml/forest.ts (train, predict)
   jobs.ts (background validate / process / train with DB status)
PostgreSQL (Drizzle schema in src/db/schema.ts)
   bus_stops, bus_routes, bus_trips, bus_stop_times, bus_shapes, bus_calendars, bus_calendar_dates
   dataset_imports, eticket_records, eticket_exceptions, crowd_models
External services (called from the server): OSRM foot routing, OpenStreetMap Nominatim, OpenStreetMap tiles (browser)
```

Uploaded files are stored in `uploads/` under the project root. Background jobs update status fields in `dataset_imports` and `crowd_models`, and the admin page polls those fields.

## 8. Dataset Description

### 8.1 Official Delhi bus GTFS (static timetable)

- **Source:** Delhi Open Transit Data bus static GTFS v1 (Delhi Transport Corporation and Department of Transport). The official portal is https://otd.delhi.gov.in/data/static/. The portal asks for a short form (name, e-mail, usage type and purpose) before it provides the ZIP.
- **Obtained for this build:** a public mirror listing the same OTD source (github.com/reclaimchennai/India_GTFS, `delhi/bus.zip`, 20,792,041 bytes, SHA-256 `32ce0d84…5ace988`). The checksum matched the mirror's catalogue. The mirror is a third-party copy, so it should be replaced with the portal download for an official deployment.
- **Files present:** agency.txt, stops.txt, routes.txt, trips.txt, stop_times.txt, calendar.txt, shapes.txt, feed_info.txt. calendar_dates.txt is not present.
- **Transport Stack sample:** the Transport Stack catalogue lists "Delhi Buses: GTFS Static Data" (free, auto-approved). Only a small sample ZIP is publicly downloadable. The full dataset is delivered through the portal's download instructions.

### 8.2 E-ticketing passenger records (October 2026)

- **Source:** the October 2026 Delhi bus e-ticketing export, `October-Delhi.csv.zip` (66,145,093 bytes), at the publicly hosted address listed beside the SHA256SUMS file in the Transport Stack data pack.
- **Verification:** the SHA-256 of the downloaded file (`3b0d051b…23df7be`) matches the published checksum.
- **Columns:** passenger_count, amount, vehicle_number, ticket_type_id, end_stop_name, route, start_stop_name, created_at, is_ac.
- **ETM records:** no separate ETM export was found in the catalogue or checksum file. The checksum file also references a 2026-10 DTC bus GTFS-RT archive (`delhi-dtc-bus-gtfs-rt-2026-10.7z`). It was not downloaded in this build. The ETM upload slot is available for a separate export.
- **Access:** the e-ticketing file is downloadable without registration. The Transport Stack dataset catalogue lists "Delhi Buses: GTFS-RT feed" as subscription-based. Live vehicle positions therefore require an authorised subscription.

### 8.3 Live vehicle positions

The official GTFS-RT VehiclePositions feed requires subscription. No credentials were available, so the Live Map shows simulated positions derived from the timetable and shapes. Every simulated position is labelled as simulated, and the API reports `realtime.configured = false`.

## 9. Data Preprocessing

### 9.1 GTFS

- Only bus route types are loaded (3, 11, 700–716, 800). Non-bus routes are excluded.
- Stops with missing or invalid coordinates are skipped. Duplicate IDs keep the first occurrence.
- Stop times without valid times are skipped. Missing arrival or departure times are filled from the other.
- Each trip records its stop count and first departure and last arrival. These support hourly schedules.
- Stop names are normalised (ASCII folding, lower case, punctuation removed) for matching.

### 9.2 E-ticketing records

Each row goes through these checks, in order:

1. Required columns present: route, start_stop_name, end_stop_name, created_at, passenger_count.
2. Missing route or stop names are invalid. Passenger count must be an integer from 1 to 500.
3. created_at is parsed with its offset and converted to Asia/Kolkata for date, hour and weekday.
4. Exact duplicates are detected with a 53-bit hash of every column value.
5. Valid rows are mapped to GTFS: the route name must equal a GTFS route short name (for example `8UP`). The start and end stop names must appear on one of the route's stop patterns, in order.

Invalid, duplicate and unmapped rows are counted by reason. Up to 500 samples per kind are stored for inspection. Nothing is discarded silently.

### 9.3 Validation and processing workflow

- **Upload:** the file is streamed to `uploads/`. The dataset is marked Uploaded only after the write completes. A preview of the header and first rows is generated.
- **Validate (background):** GTFS checks cover required files and columns, the service calendar, and references. An unknown reference rate above 1% is an error. Passenger files are checked for required columns, invalid values, duplicates, missing values and route-name coverage.
- **Process (background):** GTFS data is replaced in one transaction (or upserted for individual files). Passenger records are mapped and stored in batches of 2,000 rows.

## 10. ML Methodology

### 10.1 Target and features

- **Target:** passengers boarding each mapped route on each service day and hour (sum of mapped records). Hours with scheduled departures but no recorded tickets are included as zero, so the model learns both demand and absence of demand.
- **Features:** hour of day, day of week, weekend flag, scheduled departures in the hour, scheduled trips per day, stop count of the route, route training mean, and route-hour training mean.
- **Residual learning:** the Random Forest predicts the residual over the route-hour training mean. The baseline is added back at prediction time.

### 10.2 Model

- Random Forest regression implemented in TypeScript (`src/lib/ml/forest.ts`): 40 bagged trees, maximum depth 9, minimum leaf 20, three random features per split, 32 quantile bins per feature, seed 20261031.
- A scikit-learn implementation was not available in the sandbox, so the forest is implemented directly in TypeScript. It runs in the same process as the application.

### 10.3 Time-aware split and baselines

- Service days are sorted. The first 70% train, the next 15% validate, and the final days test.
- Route statistics are computed on the training period only.
- Baselines: (a) route-hour training mean (fallback: route mean); (b) network hour mean.
- Metrics: MAE, RMSE and R² on the validation and test periods.

## 11. Crowd Estimation

For a bus departing a stop at a given hour:

1. Predicted passengers for the route in that hour are computed by the model.
2. Predicted passengers per bus = predicted passengers ÷ scheduled departures for the route in that hour.
3. The category uses thresholds computed on the training period, over route-hours with recorded demand:

| Category | Rule |
|---|---|
| Low Crowd | no recorded demand, or per-bus value ≤ P50 |
| Medium Crowd | per-bus value ≤ P75 |
| High Crowd | per-bus value ≤ P90 |
| Very High Crowd | per-bus value > P90 |
| Crowd Data Unavailable | no trained model, no mapped records for the route, or no scheduled departure |

A journey is "Crowd Data Unavailable" when any leg lacks an estimate. Otherwise its category is the worst leg category.

These are demand estimates. Onboard occupancy needs capacity and load data, which were not available.

## 12. Route Search Algorithm

Inputs: origin stop cluster (stops within 300 m of a selected stop, or 500 m of a GPS point), destination cluster, service date, departure time, window (default 3 hours, or full day).

1. Active services for the date come from calendar.txt (weekday pattern within the start and end dates) and calendar_dates.txt (added or removed service).
2. **Direct:** a trip qualifies when it visits an origin stop and a destination stop later in its stop sequence, departs the origin inside the window, and runs on an active service. One result per trip (earliest boarding).
3. **One transfer:** trip A visits an origin stop and then a stop X. Trip B visits a stop Y and then a destination stop, both later in sequence. X and Y must have the same normalised name and lie within 400 m of each other. The wait must be between 3 and 60 minutes. The two trips must differ, and the two routes must differ.
4. Duplicates are removed by keeping the earliest arrival for each (trip A, trip B) pair. Metro-named stops are excluded from endpoints, transfers and intermediate lists.
5. Each leg's distance follows the GTFS shape between the boarding and alighting stops (nearest-point projection). Routes without shapes fall back to stop-to-stop distances and are labelled that way.

Limits: at most 500 direct and 200 connecting options are returned. Two-transfer journeys and walking transfers between different-named stops are not searched.

## 13. Map Implementation

- **Tiles:** OpenStreetMap through React Leaflet.
- **Route lines:** GTFS `shapes.txt` polylines. Trips without shapes are not drawn.
- **Walking:** OSRM foot profile (routing.openstreetmap.de), requested from the server. If it is unavailable the UI shows only a straight-line distance label and draws no line.
- **Location:** browser Geolocation with permission handling. The accuracy circle is shown. Positions are used in memory, and reverse geocoding uses Nominatim through the server with a nearest-stop fallback.
- **Controls:** zoom in and out, recenter, full screen, and route selection.
- **Simulated buses:** interpolated along the GTFS shape for trips in progress at the chosen time. Always labelled "simulated" in the map legend, markers and panel.

## 14. Frontend

- Next.js App Router with React 19 and TypeScript. A single root layout provides the persistent navbar and footer.
- Tailwind CSS with a green-and-off-white theme. Responsive navigation: horizontal links on large screens, a menu button elsewhere.
- Pages: Home, Plan Journey, Results, Live Map, Crowd Prediction, Analytics, Compare Buses, Recommendations, About, Admin Dashboard.
- Location autocomplete searches the GTFS stop list through `/api/stops/search`. It supports recent places, a clear control, a GPS action, and a helpful error for unknown places.
- Results: every valid bus is shown by default. Crowd filters (All, Low, Medium, High, Very High, Unavailable) apply only when selected and can be combined. Five sorts are available. Clear filters resets everything.
- Charts use Recharts with values from the API. Nothing is hard-coded.

## 15. Backend

- Route handlers under `src/app/api`. Each handler validates parameters and returns a JSON error with a message and field when input is invalid.
- Background jobs for validation, processing and training. Each job updates status and progress fields in PostgreSQL.
- Drizzle ORM for schema, inserts and queries. Batch inserts are limited to 2,000 rows per statement.
- CORS headers are included on responses. `GET /api` lists all endpoints.

### 15.1 Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | /api/health | Database check |
| GET | /api/locations | Featured places resolved to GTFS stops, or `?q=` search |
| GET | /api/stops/search | Stop autocomplete (`?q=`) or nearest stops (`?near=lat,lon`) |
| GET | /api/routes | Route search (`?q=`) or route detail (`?routeId=`) |
| GET | /api/journeys/search | Direct and one-transfer options |
| GET | /api/buses | Upcoming departures at a stop with crowd estimates |
| GET | /api/crowd/predict | Route-hour prediction (`?routeId=`) or ranking (`?mode=ranking`) |
| GET | /api/crowd/analytics | Dataset totals, model metrics, category distribution |
| GET | /api/analytics/hourly | Hourly and daily demand |
| GET | /api/analytics/routes | Route-wise volume with period filter |
| GET | /api/recommendations | Fastest, least crowded, best overall, alternatives, scoring |
| GET | /api/compare | Up to three options (`?options=key1;key2`) |
| GET | /api/map/route | GTFS shape and stops, or walking route (`?mode=walk`) |
| GET | /api/map/vehicles | Simulated bus positions |
| GET | /api/geocode/reverse | Address lookup with nearest-stop fallback |
| POST | /api/admin/dataset/upload | Upload a dataset (multipart) |
| GET / DELETE | /api/admin/dataset/status | List or delete datasets |
| POST | /api/admin/dataset/validate | Start validation |
| POST | /api/admin/dataset/process | Start processing (`replace` option) |
| POST | /api/admin/model/train | Start model training |
| GET | /api/admin/model/status | Latest model status and metrics |

### 15.2 Scoring for recommendations

Score = 0.45 × normalised duration + 0.35 × crowd score + 0.15 × transfer score + 0.05 × walking score. Lower is better. Crowd score: Low 0, Medium 0.33, High 0.67, Very High 1, unavailable 0.5 (neutral). Transfer score caps at two transfers. Walking score is walking metres ÷ 1000, capped at 1. Duration is normalised across the candidate set.

## 16. Testing

Tests were run against the running application with the official datasets loaded.

| Area | What was run | Result |
|---|---|---|
| Pages | HTTP requests to all ten public routes | All return 200 |
| Autocomplete | "kashm", "dwarka sector 21", "metro", "zzqxq" | Stops returned; "Sector" matches "Sec"; metro-named stops excluded; unknown place returns a helpful message |
| Unsupported stop | `from=stop:NOPE` | 404 with a clear message |
| Direct and connecting search | Kashmere Gate → Connaught Place; AIIMS → Lajpat Nagar; Anand Vihar → Nehru Place; Shahdara → Janakpuri; Rohini Sec 7 → Azadpur | Results returned from the timetable; see Actual Results |
| "India Gate" | Stop search | No stop with that name in the official feed; reported as not found |
| Crowd prediction | Route and ranking requests | Predictions and categories returned |
| Analytics | Hourly, daily, route-wise and peak/off-peak requests | Values match processing counts |
| Compare | Two options from search | Highlights and reasons returned |
| Recommendations | Rohini Sec 7 → Azadpur | Ranking and reasons returned |
| Map geometry | Route 1000 | 250 shape points and 67 stops |
| Simulated vehicles | Route 1000 at 09:00 | Simulated position returned, labelled simulated |
| Walking route | 28.6139,77.2090 → 28.62,77.22 | 1,772 m road route |
| Reverse geocoding | 28.6139,77.2090 | Address from Nominatim |
| Upload pipeline (GTFS) | ZIP upload, validate, process (replace) | Valid; 6,812 stops, 2,554 routes, 65,322 trips, 2,385,381 stop times |
| Upload pipeline (e-ticketing) | ZIP upload, validate, process | Validated and processed; see Actual Results |
| Model training | Train on the processed dataset | Ready; metrics below |
| Admin status | Dataset and model status | Returned as expected |

Known failure found and fixed: the first processing run failed with "Maximum call stack size exceeded" because a buffer could exceed the Postgres bind-parameter limit. Inserts are now capped at 2,000 rows per statement, and the rerun completed.

Not tested in this environment: interactive browser behaviour (permission prompts, drag-and-drop, map clicks, responsive layouts on devices). These depend on a real browser and were not automated here.

## 17. Actual Results

### 17.1 GTFS timetable (active dataset)

| Item | Value |
|---|---|
| Bus routes | 2,554 |
| Stops | 6,812 |
| Trips | 65,322 |
| Stop times | 2,385,381 |
| Shapes | 2,525 (319,888 points) |
| Service calendar | 2025-01-01 to 2040-01-01 (1 service) |
| Validation | Valid, 0 errors, 0 warnings |

### 17.2 E-ticketing records (October 2026)

| Item | Value |
|---|---|
| Total rows | 2,559,899 |
| Valid rows | 2,559,899 |
| Invalid rows | 0 |
| Exact duplicates | 0 |
| Mapped to GTFS | 1,304,982 (51.0%) |
| Unmapped | 1,254,917 (49.0%) |
| Unmapped reasons | start stop not on route: 875,810; end stop not on route: 378,212; stop order invalid: 511; route not in GTFS: 384 |
| Route names in data | 2,259 |
| Routes with mapped records | 2,123 |
| Passengers (all rows) | 2,753,606 |
| Passengers (mapped rows) | 1,405,097 |
| Service dates | 2026-10-01 to 2026-10-31 (31 days) |
| AC / non-AC rows | 2,059,092 / 500,807 |
| Peak-hour share (08:00–10:59, 17:00–20:59) | 64.2% of passengers |

Stop-name mismatches are the main cause of unmapped rows. Examples include names in the ETM export that differ from GTFS wording, and boarding and alighting stops that are not on the same route pattern. These are reported in the Admin Dashboard.

### 17.3 Crowd prediction model

| Item | Value |
|---|---|
| Algorithm | Random Forest on residuals over the route-hour training mean (40 trees, depth 9) |
| Routes | 2,123 |
| Split | Train 21 days (2026-10-01 to 10-21); validation 5 days (10-22 to 10-26); test 5 days (10-27 to 10-31) |
| Training grid rows | 504,924 |
| Sampled training rows | 59,996 |
| Test rows | 120,220 |

Out-of-time evaluation:

| Model | Test MAE | Test RMSE | Test R² | Validation MAE | Validation R² |
|---|---|---|---|---|---|
| Random Forest (this model) | 0.9459 | 2.4500 | 0.8618 | 0.8607 | 0.8615 |
| Baseline: route-hour training mean | 0.9461 | 2.5019 | 0.8559 | 0.9081 | 0.8384 |
| Baseline: network hour mean | 2.5418 | 6.4528 | 0.0411 | 2.4067 | 0.0373 |

On the test period the forest is marginally better than the route-hour baseline on RMSE and R², and about equal on MAE. On validation it is better on MAE and R². The network-hour baseline is far weaker, which confirms that route identity matters.

Crowd thresholds (passengers per scheduled bus, over 160,010 training route-hours with recorded demand): Low up to 1.0, Medium up to 2.0, High up to 4.8, Very High above 4.8.

Category distribution across route-hours for the 2026-10 model: Low 19,995; Medium 1,875; High 1,449; Very High 725. Highest per-bus estimates at 18:00 on 2026-11-23 include route 717B DOWN (25.6 passengers per bus) and route 801-IGI-INDDOWN (25.4).

These figures are estimates of ticket demand. They have not been validated against onboard occupancy counts.

## 18. Limitations

- Crowd levels estimate ticket demand, not onboard occupancy. No capacity or load-count data was available.
- Mapping covers about half of the e-ticketing rows. Most unmapped rows have stop names that do not match the GTFS feed for that route. Improving matching would increase training coverage.
- The forest is only marginally better than the route-hour baseline on the test period. The model is kept because it is better on validation, and it can be replaced by the baseline if future data changes that.
- Live bus positions are simulated. Live GTFS-Realtime needs authorised access.
- The GTFS feed used here is a third-party mirror of the OTD source. Use the portal download for an official deployment.
- Journeys support up to one transfer. Walking transfers are limited to stops with the same name within 400 m.
- The admin area has no sign-in. Restrict it at the network level before public deployment.
- Browser behaviour (GPS prompts, drag-and-drop, map clicks) was not automated.

## 19. Future Scope

- Connect an authorised GTFS-Realtime VehiclePositions feed for live bus positions.
- Improve e-ticket to GTFS stop matching, using fuzzy matching and manual alias tables.
- Add admin authentication and roles.
- Support two-transfer journeys and walking transfers.
- Add onboard occupancy inputs when they become available.
- Process the 2026-10 GTFS-RT archive for historical vehicle-position analysis.

## 20. Conclusion

SmartTransit loads the official Delhi bus timetable, searches direct and one-transfer journeys from it, and shows each bus with its route geometry and estimated crowd level. The upload, validation, processing and training workflow runs on the October 2026 e-ticketing export. The crowd model is evaluated on later days, and its results are reported as measured. The system is bus-only and provides comparison, recommendations and analytics backed by real data.

## Appendix A: Deviations from the requested technology stack

| Requested | Implemented | Reason |
|---|---|---|
| React + Vite, React Router | Next.js App Router (React 19) | The project platform is Next.js. The App Router provides routing from a single root layout. |
| FastAPI + Python | Next.js route handlers in TypeScript | The platform runs Node.js. Python here lacked scikit-learn, and the server had no separate Python process. |
| Pandas / scikit-learn | TypeScript streaming parsers and a histogram Random Forest | Same model family, runnable in the platform process. |
| SQLite or PostgreSQL | PostgreSQL with Drizzle ORM | Existing project database. |

## Appendix B: Accessing the official datasets

1. **GTFS bus timetable:** open https://otd.delhi.gov.in/data/static/, submit the form for the bus stops, routes, stop times and trips files, and download the ZIP. Upload it in Admin as "GTFS Bus Timetable Data (ZIP)", validate it, then process it.
2. **E-ticketing October 2026:** download the ZIP from the Transport Stack data pack link. Check the SHA-256 against the published SHA256SUMS. Upload it as "E-Ticketing Passenger Records", validate it, process it, then train the model.
3. **Separate ETM export:** upload it as "ETM Records" if one is published.
4. **Live GTFS-Realtime:** requires a subscription on the Transport Stack portal. It is not configured here.
