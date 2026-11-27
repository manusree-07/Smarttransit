/**
 * Bus-only policy. Stops whose official names identify a metro station are never offered to
 * users as bus locations, transfer points or intermediate stops. Routes are bus routes only
 * (GTFS route_type 3 and bus extensions), so no metro routes are loaded.
 */
const METRO_NAME = /(^|\s)metro(\s|$)/i;

export function isMetroName(name: string): boolean {
  return METRO_NAME.test(name);
}

/** SQL predicate over bus_stops.norm_name (already lower-cased, punctuation removed). */
export const NOT_METRO_NORM_SQL = "!~ '(^| )metro( |$)'";
