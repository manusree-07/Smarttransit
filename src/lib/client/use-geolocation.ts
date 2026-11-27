"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type GeoStatus = "idle" | "requesting" | "granted" | "denied" | "unavailable" | "error";

export type GeoState = {
  status: GeoStatus;
  lat?: number;
  lon?: number;
  accuracy?: number;
  updatedAt?: number;
  message?: string;
};

/**
 * Browser geolocation with permission handling. Starts watching only when `auto` is true and
 * the user's browser permits it. Positions are kept in memory only (never stored or sent to the server
 * except for reverse geocoding when the user is using the planner).
 */
export function useGeolocation(options: { auto?: boolean } = {}) {
  const [state, setState] = useState<GeoState>({ status: "idle" });
  const watchId = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (watchId.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
    }
  }, []);

  const request = useCallback(() => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setState({ status: "unavailable", message: "Your browser does not support location access." });
      return;
    }
    stop();
    setState((s) => ({ ...s, status: "requesting", message: undefined }));
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        setState({
          status: "granted",
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          updatedAt: pos.timestamp,
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setState({
            status: "denied",
            message: "Location access is off. You can still search any bus stop or pick a point on the map.",
          });
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setState({ status: "error", message: "Your current position could not be determined right now." });
        } else {
          setState({ status: "error", message: "Location request timed out. Try again or search for a stop." });
        }
      },
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 },
    );
  }, [stop]);

  useEffect(() => {
    if (options.auto) request();
    return () => stop();
  }, [options.auto, request, stop]);

  return { ...state, request, stop };
}
