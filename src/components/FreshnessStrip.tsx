"use client";

import { useEffect, useState } from "react";
import {
  SCRAPERS,
  SCRAPER_LABELS,
  STATE_BG,
  STATE_LABEL,
  STATE_TEXT,
  ageLabel,
  parseSqliteUtc,
  type ScraperStatus,
  type StatusResponse,
} from "@/lib/freshness";

/** Window event the home page dispatches after a refresh run ends. */
export const REFRESHED_EVENT = "ufc-bc:refreshed";

const POLL_MS = 60_000;

export interface FreshnessData {
  status: StatusResponse | null;
  error: boolean;
}

/**
 * Polls GET /api/status every 60 s and on the `ufc-bc:refreshed` window
 * event. Ages are measured against the server's `generated_at`, so a skewed
 * client clock does not change them.
 */
export function useFreshness(): FreshnessData {
  const [data, setData] = useState<FreshnessData>({ status: null, error: false });

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/status", { cache: "no-store" });
        if (!res.ok) throw new Error(`status API returned ${res.status}`);
        const body = (await res.json()) as StatusResponse;
        if (!cancelled) setData({ status: body, error: false });
      } catch {
        // Keep the last good payload on screen; flag the error.
        if (!cancelled) setData((prev) => ({ status: prev.status, error: true }));
      }
    }
    load();
    const id = setInterval(load, POLL_MS);
    window.addEventListener(REFRESHED_EVENT, load);
    return () => {
      cancelled = true;
      clearInterval(id);
      window.removeEventListener(REFRESHED_EVENT, load);
    };
  }, []);

  return data;
}

/** Age of a scraper's latest run relative to the payload time, e.g. "2H AGO". */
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

function chipTitle(s: ScraperStatus, generatedAt: string): string {
  const lines = [scraperLine(s, generatedAt)];
  const now = parseSqliteUtc(generatedAt) ?? new Date();
  const good = ageLabel(s.last_success_at, now);
  lines.push(`Last good run: ${good ?? "never"} (stale after ${s.stale_after_hours}h)`);
  const data = ageLabel(s.data_updated_at, now);
  if (data) lines.push(`Newest data: ${data}`);
  return lines.join("\n");
}

const CHIP = "inline-flex items-center gap-1.5 border px-2 py-1 whitespace-nowrap";

/** Five compact chips: one per scraper, coloured by state. */
export default function FreshnessStrip({ className = "" }: { className?: string }) {
  const { status, error } = useFreshness();

  return (
    <div
      className={`flex flex-wrap gap-1.5 font-mono text-label-sm ${className}`}
      data-freshness-strip
      aria-label="Data freshness"
    >
      {status
        ? status.scrapers.map((s) => {
            const age = runAge(s, status.generated_at);
            return (
              <span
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
              </span>
            );
          })
        : SCRAPERS.map((key) => (
            <span key={key} className={`${CHIP} border-ufc-border-soft text-ufc-gray-2`}>
              <span aria-hidden className="inline-block w-1.5 h-1.5 bg-ufc-border" />
              {SCRAPER_LABELS[key]}
              <span>{error ? "--" : "..."}</span>
            </span>
          ))}
    </div>
  );
}
