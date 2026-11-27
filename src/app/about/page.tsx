"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { card, container, PageHeader } from "@/components/ui";
import { apiGet } from "@/lib/client/api";
import { PEAK_LABEL } from "@/lib/crowd-levels";

type Counts = { gtfs?: { counts: { routes: number; stops: number; trips: number; stopTimes: number } }; model?: { ready: boolean; trainingRows?: number } };

export default function AboutPage() {
  const [counts, setCounts] = useState<Counts | null>(null);
  useEffect(() => {
    apiGet<Counts>("/api/crowd/analytics").then(setCounts).catch(() => setCounts(null));
  }, []);
  const g = counts?.gtfs?.counts;

  return (
    <div className="pb-16">
      <div className={`${container} py-10`}>
        <PageHeader eyebrow="About" title="About SmartTransit" description="A bus journey planner for Delhi that combines official timetable data, road-accurate maps and estimated crowd levels." />

        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <section className={card}>
            <h2 className="text-xl font-semibold text-forest">What is SmartTransit?</h2>
            <p className="mt-3 leading-relaxed text-slate-700">
              SmartTransit is a planner for Delhi bus journeys. It lists every direct and one-transfer bus option found in the official bus timetable, shows where each bus goes and when, and adds an estimated crowd level so you can choose between a faster trip and a more comfortable one.
            </p>
          </section>
          <section className={card}>
            <h2 className="text-xl font-semibold text-forest">The problem being addressed</h2>
            <p className="mt-3 leading-relaxed text-slate-700">
              Bus timetables tell you when a bus runs, not how full it is likely to be. Commuters often make the trip decision without that information, and transfers are hard to compare by hand.
            </p>
          </section>
          <section className={card}>
            <h2 className="text-xl font-semibold text-forest">Project objectives</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed text-slate-700">
              <li>Search every valid bus journey between two places, built only from the official GTFS timetable.</li>
              <li>Show estimated crowd levels for each bus, and say clearly when no estimate exists.</li>
              <li>Provide map views with actual route geometry, GPS pickup and nearby stops.</li>
              <li>Offer comparison, recommendations and transport demand analytics.</li>
              <li>Keep the data pipeline transparent: upload, validate, process, train and evaluate.</li>
            </ul>
          </section>
          <section className={card}>
            <h2 className="text-xl font-semibold text-forest">How it works</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-5 leading-relaxed text-slate-700">
              <li>Bus stops, routes, trips, stop times, calendars and shapes are loaded from the official GTFS bus feed.</li>
              <li>Journey search finds direct trips that visit both stops in order on a running service day, and one-transfer trips that connect at a shared stop name.</li>
              <li>Each bus leg is given a crowd estimate from the trained model for its route and departure hour.</li>
              <li>Results can be filtered, sorted, compared and mapped.</li>
            </ol>
          </section>
          <section className={`${card} lg:col-span-2`}>
            <h2 className="text-xl font-semibold text-forest">Crowd prediction explained</h2>
            <p className="mt-3 leading-relaxed text-slate-700">
              Passenger records are first checked, de-duplicated and mapped to official routes and stops. The model is a Random Forest regression that estimates how many passengers board each route in each service day and hour. It is validated on later days it has not seen and compared with simple baselines. The per-bus estimate is that prediction divided by the number of scheduled departures in the hour.
            </p>
            <div className="mt-4 grid gap-3 md:grid-cols-4">
              {[
                ["Low", "no recorded demand, or up to the 50th percentile of per-bus values"],
                ["Medium", "above the 50th, up to the 75th percentile"],
                ["High", "above the 75th, up to the 90th percentile"],
                ["Very High", "above the 90th percentile"],
              ].map(([k, v]) => (
                <div key={k} className="rounded-xl bg-slate-50 p-4">
                  <p className="font-semibold text-forest">{k}</p>
                  <p className="mt-1 text-sm text-slate-600">{v}</p>
                </div>
              ))}
            </div>
            <p className="mt-4 text-sm leading-relaxed text-slate-600">
              Peak periods used in analytics: {PEAK_LABEL}. Ticket sales are not the same as onboard occupancy, so every crowd figure in SmartTransit is an estimate of demand.
            </p>
          </section>
          <section className={card}>
            <h2 className="text-xl font-semibold text-forest">Technology stack</h2>
            <ul className="mt-3 space-y-1.5 text-sm leading-relaxed text-slate-700">
              <li>Next.js App Router and React 19 with TypeScript</li>
              <li>Tailwind CSS for the interface</li>
              <li>PostgreSQL with Drizzle ORM</li>
              <li>React Leaflet with OpenStreetMap tiles and Recharts for charts</li>
              <li>fflate for ZIP streams, read-excel-file for Excel uploads</li>
              <li>Custom Random Forest implementation in TypeScript (no external ML service)</li>
              <li>OSRM foot routing and Nominatim reverse geocoding, called from the server</li>
            </ul>
          </section>
          <section className={card}>
            <h2 className="text-xl font-semibold text-forest">Data sources</h2>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-slate-700">
              <li>
                <span className="font-semibold">Delhi bus GTFS (static):</span> Delhi Open Transit Data bus feed, obtained from a public mirror (reclaimchennai/India_GTFS). The official download is at otd.delhi.gov.in and needs a short registration form.
              </li>
              <li>
                <span className="font-semibold">E-ticketing records, October 2026:</span> file published by the Transport Stack data pack. Its SHA-256 matches the published checksum.
              </li>
              <li>
                <span className="font-semibold">Map tiles and reverse geocoding:</span> OpenStreetMap contributors.
              </li>
            </ul>
            {g ? (
              <p className="mt-4 rounded-xl bg-brand-50 p-4 text-sm text-brand-600">
                Loaded in this deployment: {g.routes.toLocaleString()} bus routes, {g.stops.toLocaleString()} stops, {g.trips.toLocaleString()} trips and {g.stopTimes.toLocaleString()} stop times.
              </p>
            ) : null}
          </section>
          <section className={card}>
            <h2 className="text-xl font-semibold text-forest">Limitations</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-slate-700">
              <li>Crowd levels estimate ticket demand, not onboard occupancy. Bus capacity and load counts are not available.</li>
              <li>Bus positions are simulated from the timetable. Live GTFS-Realtime needs authorised access, which is not configured.</li>
              <li>Some e-ticket stop names do not match GTFS names exactly, so part of the passenger data cannot be mapped. The counts are reported in the Admin Dashboard.</li>
              <li>Journeys use up to one transfer. Transfers are allowed between stops with the same name.</li>
              <li>Only bus routes and bus stops are included. Stops that are named after rail stations are kept out of location search, so the app is bus-only.</li>
              <li>The admin area has no login yet. Restrict it at the network level before any public deployment.</li>
            </ul>
          </section>
          <section className={card}>
            <h2 className="text-xl font-semibold text-forest">Future improvements</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-slate-700">
              <li>Connect an authorised GTFS-Realtime VehiclePositions feed for real bus GPS.</li>
              <li>Improve stop-name matching between e-ticket and GTFS records.</li>
              <li>Add admin sign-in and role-based access.</li>
              <li>Support two-transfer journeys and walking transfers between nearby stops.</li>
              <li>Add onboard occupancy inputs where they become available.</li>
            </ul>
            <p className="mt-4 text-sm text-slate-600">
              Want to see the crowd model? Visit the <Link href="/crowd-prediction" className="font-semibold text-brand-600">Crowd Prediction</Link> or <Link href="/analytics" className="font-semibold text-brand-600">Analytics</Link> pages.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
