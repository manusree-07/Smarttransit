import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Bus,
  GitCompare,
  Map as MapIcon,
  MapPin,
  Route,
  Sparkles,
  Users,
} from "lucide-react";
import { container } from "@/components/ui";

const FEATURES = [
  {
    title: "Smart Journey Planning",
    text: "Direct and one-transfer bus journeys from the official Delhi timetable, with GPS pickup and map-based selection.",
    href: "/planner",
    icon: Route,
  },
  {
    title: "Crowd Prediction",
    text: "Estimated demand for each bus departure, learned from e-ticketing records and shown as Low to Very High.",
    href: "/crowd-prediction",
    icon: Users,
  },
  {
    title: "Bus Tracking",
    text: "Road-accurate route maps and simulated bus positions along official route geometry, clearly labelled.",
    href: "/map",
    icon: MapIcon,
  },
  {
    title: "Route Comparison",
    text: "Put up to three buses side by side on duration, crowd level, transfers and walking.",
    href: "/compare",
    icon: GitCompare,
  },
  {
    title: "Smart Recommendations",
    text: "Fastest, least crowded and best overall options, with a transparent score and the reasons behind each pick.",
    href: "/recommendations",
    icon: Sparkles,
  },
  {
    title: "Travel Analytics",
    text: "Hourly, daily and route-wise passenger demand from processed records, with peak and off-peak views.",
    href: "/analytics",
    icon: BarChart3,
  },
];

const STEPS = [
  { title: "Set your start", text: "Use your current location, search a bus stop, or tap the map." },
  { title: "Choose a destination", text: "Pick any bus stop or place in Delhi from the official stop list." },
  { title: "Compare options", text: "See every direct and connecting bus, with times, distance and crowd estimates." },
  { title: "Travel with confidence", text: "Check the route on the map, the stops on the way and the transfer details." },
];

const BENEFITS = [
  "Every valid bus is shown by default, including high-crowd options. Nothing is hidden automatically.",
  "Timetables come from the official Delhi bus GTFS feed. Routes are never invented.",
  "Crowd levels are labelled honestly as estimates, and unavailable data is shown as unavailable.",
  "Works on phones and desktops, with location used only while you plan.",
];

export default function HomePage() {
  return (
    <div>
      <section className="relative isolate overflow-hidden bg-forest text-white">
        <div
          className="absolute inset-0 -z-10 bg-cover bg-center opacity-40"
          style={{ backgroundImage: "url(/images/hero-delhi-bus.jpg)" }}
          aria-hidden="true"
        />
        <div className="absolute inset-0 -z-10 bg-gradient-to-br from-forest via-forest/90 to-forest-700/70" aria-hidden="true" />
        <div className={`${container} grid gap-10 py-20 md:py-28 lg:grid-cols-[1.1fr_0.9fr] lg:items-center`}>
          <div className="animate-fade-up">
            <p className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-brand-50 ring-1 ring-white/15">
              <Bus size={14} aria-hidden="true" /> Delhi bus network
            </p>
            <h1 className="mt-6 text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl">
              Make Every Journey <span className="text-brand-50">Smarter.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-white/85">
              Discover better bus journeys with intelligent crowd predictions and location insights.
            </p>
            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <Link
                href="/planner"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand px-6 py-3.5 text-base font-semibold text-white shadow-lg shadow-black/20 transition hover:bg-brand-600"
              >
                Plan Your Journey <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <Link
                href="/map"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-white/10 px-6 py-3.5 text-base font-semibold text-white ring-1 ring-white/25 transition hover:bg-white/20"
              >
                <MapPin size={18} aria-hidden="true" /> Explore Live Map
              </Link>
            </div>
          </div>
          <div className="animate-fade-up hidden lg:block" aria-hidden="true">
            <div className="relative ml-auto w-full max-w-md rounded-3xl bg-white/10 p-6 ring-1 ring-white/15 backdrop-blur">
              <div className="flex items-center justify-between text-sm text-white/80">
                <span>Kashmere Gate → Connaught Place</span>
                <span className="rounded-full bg-brand px-2.5 py-1 text-xs font-semibold text-white">Live plan</span>
              </div>
              <div className="mt-5 space-y-3">
                {["Direct bus options", "One-transfer options", "Crowd estimate per bus"].map((t) => (
                  <div key={t} className="flex items-center gap-3 rounded-xl bg-white/10 px-4 py-3 text-sm">
                    <span className="h-2.5 w-2.5 rounded-full bg-brand-50" />
                    {t}
                  </div>
                ))}
              </div>
              <p className="mt-5 text-xs text-white/60">Illustration of the planner experience.</p>
            </div>
          </div>
        </div>
      </section>

      <section className={`${container} py-16`} aria-labelledby="features-heading">
        <div className="max-w-2xl">
          <h2 id="features-heading" className="text-3xl font-bold tracking-tight text-forest">
            Everything you need for a bus trip
          </h2>
          <p className="mt-2 text-slate-600">Each feature opens its own page with the full tools.</p>
        </div>
        <div className="mt-8 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {FEATURES.map((f) => (
            <Link
              key={f.title}
              href={f.href}
              className="group rounded-2xl bg-white p-6 shadow-[0_6px_24px_rgba(15,61,46,0.08)] ring-1 ring-black/5 transition hover:-translate-y-0.5 hover:shadow-[0_14px_36px_rgba(15,61,46,0.14)]"
            >
              <span className="grid h-12 w-12 place-items-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-brand/15">
                <f.icon size={22} aria-hidden="true" />
              </span>
              <h3 className="mt-5 text-lg font-semibold text-forest">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.text}</p>
              <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600">
                Open {f.title.toLowerCase()} <ArrowRight size={15} className="transition group-hover:translate-x-0.5" aria-hidden="true" />
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="bg-white py-16" aria-labelledby="how-heading">
        <div className={container}>
          <h2 id="how-heading" className="text-3xl font-bold tracking-tight text-forest">
            How it works
          </h2>
          <ol className="mt-8 grid gap-5 md:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-2xl bg-offwhite p-6 ring-1 ring-black/5">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-forest text-sm font-bold text-white">{i + 1}</span>
                <h3 className="mt-4 font-semibold text-forest">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className={`${container} grid gap-10 py-16 lg:grid-cols-2`} aria-labelledby="benefits-heading">
        <div>
          <h2 id="benefits-heading" className="text-3xl font-bold tracking-tight text-forest">
            Benefits for daily commuters
          </h2>
          <ul className="mt-6 space-y-4">
            {BENEFITS.map((b) => (
              <li key={b} className="flex gap-3 text-[15px] leading-relaxed text-slate-700">
                <span className="mt-1 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand text-xs font-bold text-white">✓</span>
                {b}
              </li>
            ))}
          </ul>
        </div>
        <div id="about" className="rounded-3xl bg-forest p-8 text-white md:p-10">
          <h2 className="text-2xl font-bold tracking-tight">About SmartTransit</h2>
          <p className="mt-4 leading-relaxed text-white/85">
            SmartTransit helps you plan Delhi bus journeys using the official bus timetable. It combines direct and connecting
            options with estimated crowd levels, so you can choose between a faster trip and a more comfortable one.
          </p>
          <p className="mt-4 leading-relaxed text-white/75">
            Crowd estimates are predictions from ticketing records. They describe demand, not measured onboard occupancy.
          </p>
          <Link href="/about" className="mt-6 inline-flex items-center gap-2 font-semibold text-brand-50 hover:text-white">
            Read the full overview <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </section>
    </div>
  );
}
