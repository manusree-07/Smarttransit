/**
 * Crowd categories and thresholds (client-safe constants).
 *
 * The category is derived from the model's predicted passengers per scheduled bus
 * (route, departure hour). Cut-offs are the 50th, 75th and 90th percentiles of the
 * observed passengers-per-bus values in the model's training period, stored with each
 * trained model:
 *   Low          <= P50
 *   Medium       <= P75
 *   High         <= P90
 *   Very High    >  P90
 * These describe ESTIMATED DEMAND from ticket records, not measured onboard occupancy.
 */

export type CrowdKey = "low" | "medium" | "high" | "very_high" | "unavailable";

export const CROWD_LEVELS: Record<
  CrowdKey,
  { label: string; short: string; color: string; bg: string; ring: string; rank: number }
> = {
  low: { label: "Low Crowd", short: "Low", color: "#15803d", bg: "#dcfce7", ring: "#22c55e", rank: 1 },
  medium: { label: "Medium Crowd", short: "Medium", color: "#a16207", bg: "#fef9c3", ring: "#eab308", rank: 2 },
  high: { label: "High Crowd", short: "High", color: "#c2410c", bg: "#ffedd5", ring: "#f97316", rank: 3 },
  very_high: { label: "Very High Crowd", short: "Very High", color: "#b91c1c", bg: "#fee2e2", ring: "#ef4444", rank: 4 },
  unavailable: {
    label: "Crowd Data Unavailable",
    short: "Unavailable",
    color: "#475569",
    bg: "#f1f5f9",
    ring: "#94a3b8",
    rank: 0,
  },
};

export const CROWD_FILTER_OPTIONS: { key: CrowdKey | "all"; label: string }[] = [
  { key: "all", label: "All Buses" },
  { key: "low", label: "Low Crowd" },
  { key: "medium", label: "Medium Crowd" },
  { key: "high", label: "High Crowd" },
  { key: "very_high", label: "Very High Crowd" },
  { key: "unavailable", label: "Crowd Data Unavailable" },
];

export const SORT_OPTIONS: { key: string; label: string }[] = [
  { key: "least_crowded", label: "Least Crowded" },
  { key: "most_crowded", label: "Most Crowded" },
  { key: "fastest", label: "Fastest Journey" },
  { key: "shortest", label: "Shortest Duration" },
  { key: "earliest", label: "Earliest Departure" },
];

/** Peak periods used for analytics: 08:00-10:59 and 17:00-20:59 (documented in About). */
export function isPeakHour(hour: number): boolean {
  return (hour >= 8 && hour < 11) || (hour >= 17 && hour < 21);
}

export const PEAK_LABEL = "08:00-10:59 and 17:00-20:59";
