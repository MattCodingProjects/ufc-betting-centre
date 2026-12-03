"use client";

import { useSyncExternalStore } from "react";
import {
  SCRAPERS,
  SCRAPER_LABELS,
  STATE_BG,
  STATE_LABEL,
  STATE_TEXT,
  ageLabel,
  parseSqliteUtc,
  type ScraperStatus,
} from "@/lib/freshness";
import {
  getFreshnessServerSnapshot,
  getFreshnessSnapshot,
  subscribeFreshness,
  type FreshnessData,
} from "@/lib/freshnessStore";

export { REFRESHED_EVENT, type FreshnessData } from "@/lib/freshnessStore";

/**
 * The latest GET /api/status payload. Every caller shares one poller (every
 * 60 s and on the `ufc-bc:refreshed` window event, see
 * src/lib/freshnessStore.ts), so the Navbar and the strip cost one request.
 */
export function useFreshness(): FreshnessData {
  return useSyncExternalStore(
    subscribeFreshness,
    getFreshnessSnapshot,
    getFreshnessServerSnapshot
  );
}

/** Age of a scraper's latest run relative to the payload time, e.g. "2 H AGO". */
export function runAge(s: ScraperStatus, generatedAt: string): string | null {
  const now = parseSqliteUtc(generatedAt) ?? new Date();
  return ageLabel(s.latest?.finished_at, now);
}

/** One line per scraper, for title tooltips. */
export function scraperLine(s: ScraperStatus, generatedAt: string): string {
  if (!s.latest) return `${s.label}: NEVER RUN`;
  const age = runAge(s, generatedAt);
  const msg = s.latest.message ? ` (${s.latest.message})` : "";
  return `${s.label}: ${STATE_LABEL[s.state]}${age ? `, ${age}` : ""}${msg}`;
}

/** Last good run and newest data: the tooltip lines below the status line. */
function historyLines(s: ScraperStatus, generatedAt: string): string[] {
  const now = parseSqliteUtc(generatedAt) ?? new Date();
  const good = ageLabel(s.last_success_at, now);
  const lines = [`Last good run: ${good ?? "never"} (stale after ${s.stale_after_hours}h)`];
  const data = ageLabel(s.data_updated_at, now);
  if (data) lines.push(`Newest data: ${data}`);
  return lines;
}

function chipTitle(s: ScraperStatus, generatedAt: string): string {
  return [scraperLine(s, generatedAt), ...historyLines(s, generatedAt)].join("\n");
}

/** What the chip does not show: the run message and the history lines. */
function chipDetails(s: ScraperStatus, generatedAt: string): string {
  const message = s.latest?.message ? [s.latest.message] : [];
  return [...message, ...historyLines(s, generatedAt)].join(". ");
}

const CHIP = "inline-flex items-center gap-1.5 border px-2 py-1 whitespace-nowrap";

/** Five compact chips: one per scraper, coloured by state. */
export default function FreshnessStrip({ className = "" }: { className?: string }) {
  const { status, error } = useFreshness();

  return (
    // role="list": Safari drops list semantics when list-style is none.
    <ul
      role="list"
      className={`flex flex-wrap gap-1.5 font-mono text-label-sm ${className}`}
      data-freshness-strip
      aria-label="Data freshness"
    >
      {status
        ? status.scrapers.map((s) => {
            const age = runAge(s, status.generated_at);
            return (
              <li
                key={s.scraper}
                data-freshness={s.scraper}
                data-state={s.state}
                title={chipTitle(s, status.generated_at)}
                className={`${CHIP} border-ufc-border`}
              >
                <span aria-hidden className={`inline-block w-1.5 h-1.5 ${STATE_BG[s.state]}`} />
                <span className="text-ufc-gray-1">{s.label}</span>
                <span className={STATE_TEXT[s.state]}>{STATE_LABEL[s.state]}</span>
                {age && (
                  <span className="text-ufc-gray-2">
                    {age === "JUST NOW" ? "NOW" : age.replace(" AGO", "")}
                  </span>
                )}
                {/* The title tooltip is mouse-only; the same details for everyone else. */}
                <span className="sr-only">. {chipDetails(s, status.generated_at)}.</span>
              </li>
            );
          })
        : SCRAPERS.map((key) => (
            <li key={key} className={`${CHIP} border-ufc-border-soft text-ufc-gray-2`}>
              <span aria-hidden className="inline-block w-1.5 h-1.5 bg-ufc-border" />
              {SCRAPER_LABELS[key]}
              <span>{error ? "--" : "..."}</span>
            </li>
          ))}
    </ul>
  );
}
