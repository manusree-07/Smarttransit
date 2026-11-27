import Link from "next/link";
import { Route } from "lucide-react";

const LINKS = [
  { href: "/planner", label: "Plan Journey" },
  { href: "/map", label: "Live Map" },
  { href: "/crowd-prediction", label: "Crowd Prediction" },
  { href: "/analytics", label: "Analytics" },
  { href: "/compare", label: "Compare Buses" },
  { href: "/recommendations", label: "Recommendations" },
  { href: "/about", label: "About" },
];

export function SiteFooter() {
  return (
    <footer className="mt-16 bg-forest text-white">
      <div className="mx-auto grid max-w-[1440px] gap-10 px-4 py-12 sm:px-6 md:grid-cols-3 lg:px-8">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-white">
              <Route size={20} />
            </span>
            <span className="text-lg font-bold tracking-tight">
              Smart<span className="text-brand-50">Transit</span>
            </span>
          </div>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-white/75">
            Bus journey planning for Delhi using official timetable data, road-accurate maps and estimated crowd levels.
          </p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-2 text-sm">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="text-white/80 transition hover:text-white">
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="space-y-3 text-sm leading-relaxed text-white/75">
          <p>
            <span className="font-semibold text-white">Bus network only.</span> Routes and stops come from the official Delhi GTFS
            bus timetable.
          </p>
          <p>
            Crowd levels are <span className="font-semibold text-white">estimated demand</span> predicted from e-ticketing records,
            not measured onboard occupancy. Vehicle positions are simulated unless an authorised live feed is connected.
          </p>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-2 px-4 py-5 text-xs text-white/60 sm:flex-row sm:justify-between sm:px-6 lg:px-8">
          <span>© {new Date().getFullYear()} SmartTransit</span>
          <span>Map data © OpenStreetMap contributors. Timetable data: Delhi Open Transit Data (GTFS).</span>
        </div>
      </div>
    </footer>
  );
}
