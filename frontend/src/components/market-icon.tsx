import { ChartNoAxesCombined, Trophy } from "lucide-react";

/** Keep the event artwork consistent between discovery and the market board. */
export function MarketIcon({ title, category }: { title: string; category?: string }) {
  const Icon = category === "Sports" ? Trophy : ChartNoAxesCombined;
  return (
    <span aria-hidden className="ui-lift grid size-14 shrink-0 place-items-center rounded-control border border-line bg-panel text-signal sm:size-16">
      {/\bNFL\b/i.test(title) ? (
        <svg viewBox="0 0 56 56" fill="none" stroke="currentColor" strokeWidth="1.6" className="size-12">
          <g transform="rotate(-38 28 28)">
            <path d="M3 28C9 10 47 10 53 28C47 46 9 46 3 28Z" />
            <path d="M3 28Q28 20 53 28M3 28Q28 41 53 28" strokeWidth="1" />
            <path d="M14 18Q10 28 14 38M42 18Q46 28 42 38" strokeWidth="3" />
            <path d="M20 24.5Q28 23.5 36 24.5M22 21v6m4-6v6m4-6v6m4-6v6" stroke="var(--color-fg)" />
          </g>
        </svg>
      ) : <Icon size={26} strokeWidth={1.5} />}
    </span>
  );
}
