import { CROWD_LEVELS, type CrowdKey } from "@/lib/crowd-levels";

export function CrowdBadge({ k, short = false, className = "" }: { k: CrowdKey; short?: boolean; className?: string }) {
  const c = CROWD_LEVELS[k];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${className}`}
      style={{ background: c.bg, color: c.color }}
    >
      <span className="h-2 w-2 rounded-full" style={{ background: c.ring }} aria-hidden="true" />
      {short ? c.short : c.label}
    </span>
  );
}
