"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Menu, Route, X } from "lucide-react";

export const NAV_ITEMS = [
  { href: "/", label: "Home" },
  { href: "/planner", label: "Plan Journey" },
  { href: "/map", label: "Live Map" },
  { href: "/crowd-prediction", label: "Crowd Prediction" },
  { href: "/analytics", label: "Analytics" },
  { href: "/compare", label: "Compare Buses" },
  { href: "/recommendations", label: "Recommendations" },
  { href: "/about", label: "About" },
  { href: "/admin", label: "Admin Dashboard" },
];

export function SiteHeader() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className="sticky top-0 z-[1100] border-b border-black/5 bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link href="/" className="flex items-center gap-2.5" aria-label="SmartTransit home">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-white shadow-sm">
            <Route size={20} strokeWidth={2.2} />
          </span>
          <span className="text-[17px] font-bold tracking-tight text-forest">
            Smart<span className="text-brand">Transit</span>
          </span>
        </Link>

        <nav aria-label="Main navigation" className="hidden items-center gap-0.5 2xl:flex">
          {NAV_ITEMS.map((item) => {
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`rounded-lg px-2.5 py-2 text-[13px] font-medium transition ${
                  active ? "bg-brand-50 text-brand-600" : "text-slate-600 hover:bg-slate-100 hover:text-forest"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          <Link
            href="/planner"
            className="hidden items-center rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-600 sm:inline-flex"
          >
            Plan Your Journey
          </Link>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? "Close navigation" : "Open navigation"}
            className="grid h-10 w-10 place-items-center rounded-xl text-forest ring-1 ring-forest/15 transition hover:bg-forest/5 2xl:hidden"
          >
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      {open ? (
        <nav id="mobile-nav" aria-label="Mobile navigation" className="animate-fade-up border-t border-black/5 bg-white 2xl:hidden">
          <div className="mx-auto grid max-w-[1440px] gap-1 px-4 py-3 sm:grid-cols-2 sm:px-6">
            {NAV_ITEMS.map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-xl px-4 py-3 text-[15px] font-medium ${
                    active ? "bg-brand-50 text-brand-600" : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
            <Link
              href="/planner"
              onClick={() => setOpen(false)}
              className="mt-1 rounded-xl bg-brand px-4 py-3 text-center text-[15px] font-semibold text-white sm:col-span-2"
            >
              Plan Your Journey
            </Link>
          </div>
        </nav>
      ) : null}
    </header>
  );
}
