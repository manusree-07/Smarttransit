import { CORS_HEADERS, ok, optionsResponse } from "@/lib/http";

export const dynamic = "force-dynamic";

const ENDPOINTS = [
  { method: "GET", path: "/api/health", description: "Database connectivity check" },
  { method: "GET", path: "/api/locations", description: "Featured Delhi places resolved to GTFS stops, or ?q= place search" },
  { method: "GET", path: "/api/stops/search", description: "Autocomplete over all bus stops (?q=) or nearest stops (?near=lat,lon)" },
  { method: "GET", path: "/api/routes", description: "Search bus routes (?q=) or route detail with stop sequence (?routeId=)" },
  { method: "GET", path: "/api/journeys/search", description: "Direct and one-transfer bus journeys (from, to, date, time, window)" },
  { method: "GET", path: "/api/buses", description: "Upcoming departures of a route at a stop with crowd estimates" },
  { method: "GET", path: "/api/crowd/predict", description: "Route crowd prediction by hour (?routeId=) or network ranking (?mode=ranking)" },
  { method: "GET", path: "/api/crowd/analytics", description: "Dataset totals, model metrics and crowd category distribution" },
  { method: "GET", path: "/api/analytics/hourly", description: "Hourly and daily passenger demand from processed records" },
  { method: "GET", path: "/api/analytics/routes", description: "Route-wise passenger volume with period filters" },
  { method: "GET", path: "/api/recommendations", description: "Fastest, least crowded and best overall journeys with scoring reasons" },
  { method: "GET", path: "/api/compare", description: "Compare up to three journey options (?options=key1;key2&date=)" },
  { method: "GET", path: "/api/map/route", description: "GTFS shape geometry and stops (?routeId= or ?tripId=) or OSRM walking route (?mode=walk)" },
  { method: "GET", path: "/api/map/vehicles", description: "Simulated bus positions along GTFS shapes (never presented as live GPS)" },
  { method: "GET", path: "/api/geocode/reverse", description: "Reverse geocoding via OpenStreetMap Nominatim (?lat=&lon=)" },
  { method: "POST", path: "/api/admin/dataset/upload", description: "Upload GTFS, e-ticketing or ETM files (multipart form)" },
  { method: "GET", path: "/api/admin/dataset/status", description: "List datasets and platform status" },
  { method: "DELETE", path: "/api/admin/dataset/status?id=", description: "Delete an uploaded dataset that is not active" },
  { method: "POST", path: "/api/admin/dataset/validate", description: "Validate an uploaded dataset (background job)" },
  { method: "POST", path: "/api/admin/dataset/process", description: "Process a validated dataset (background job)" },
  { method: "POST", path: "/api/admin/model/train", description: "Train the crowd prediction model (background job)" },
  { method: "GET", path: "/api/admin/model/status", description: "Latest model status, metrics and thresholds" },
];

export function GET() {
  return ok({
    name: "SmartTransit API",
    version: "1.0.0",
    scope: "Delhi bus network only",
    endpoints: ENDPOINTS,
    cors: CORS_HEADERS,
  });
}

export function OPTIONS() {
  return optionsResponse();
}
