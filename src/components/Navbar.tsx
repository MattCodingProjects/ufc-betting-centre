"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { useFreshness, runAge } from "@/components/FreshnessStrip";
import {
  STATE_BG,
  STATE_LABEL,
  STATE_TEXT,
  ageLabel,
  parseSqliteUtc,
  type OverallState,
  type ScraperStatus,
} from "@/lib/freshness";

/** "LAST SYNC · 2H AGO" text and state, plus what the details panel lists. */
function useLastSync(): {
  text: string;
  state: OverallState;
  scrapers: ScraperStatus[];
  generatedAt: string | null;
  note: string | null;
} {
  const { status, error } = useFreshness();
  if (!status) {
    return {
      text: error ? "LAST SYNC · --" : "LAST SYNC · ...",
      state: "never",
      scrapers: [],
      generatedAt: null,
      note: error ? "STATUS UNAVAILABLE" : "LOADING STATUS",
    };
  }
  const now = parseSqliteUtc(status.generated_at) ?? new Date();
  const age = ageLabel(status.last_sync_at, now);
  return {
    text: age ? `LAST SYNC · ${age}` : "NEVER SYNCED",
    state: age ? status.overall : "never",
    scrapers: status.scrapers,
    generatedAt: status.generated_at,
    note: error ? "STATUS REFRESH FAILED; SHOWING THE LAST KNOWN STATE" : null,
  };
}

/**
 * LAST SYNC indicator as a disclosure button: it opens a small panel with
 * each scraper's state and age. Escape closes it and returns focus to the
 * button; a click outside or focus moving elsewhere closes it.
 */
function LastSync() {
  const sync = useLastSync();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  return (
    <div
      ref={wrapRef}
      className="ml-auto relative shrink-0"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
      onBlur={(e) => {
        const next = e.relatedTarget;
        if (next instanceof Node && !e.currentTarget.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        data-last-sync
        data-state={sync.state}
        className="flex items-center gap-2 font-mono text-label-sm"
      >
        <span aria-hidden className={`inline-block w-2 h-2 ${STATE_BG[sync.state]}`} />
        <span className={`whitespace-nowrap ${STATE_TEXT[sync.state]}`}>{sync.text}</span>
        <span className="sr-only">, scraper details</span>
      </button>
      <div
        id={panelId}
        hidden={!open}
        data-testid="last-sync-panel"
        className="absolute right-0 top-full mt-2 z-40 w-[min(20rem,calc(100vw-2rem))] border-2 border-white bg-ufc-dark p-3 font-mono text-label-sm"
      >
        <div className="text-ufc-gold">SCRAPERS</div>
        {sync.scrapers.length > 0 && sync.generatedAt ? (
          <ul className="mt-2 space-y-2">
            {sync.scrapers.map((s) => {
              const age = s.latest ? runAge(s, sync.generatedAt as string) : null;
              return (
                <li key={s.scraper} className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span aria-hidden className={`inline-block w-2 h-2 ${STATE_BG[s.state]}`} />
                    <span className="text-white">{s.label.toUpperCase()}</span>
                    <span className={STATE_TEXT[s.state]}>{s.latest ? STATE_LABEL[s.state] : "NEVER RUN"}</span>
                    {age && <span className="text-ufc-gray-1">{age}</span>}
                  </div>
                  {s.latest?.message && (
                    <div className="text-ufc-gray-1 mt-0.5 break-words">{s.latest.message}</div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
        {sync.note && <p className="text-ufc-gray-1 mt-2">{sync.note}</p>}
      </div>
    </div>
  );
}

/** Primary links. `exact` links are active only on that path. */
const NAV_LINKS: { href: string; label: string; exact?: boolean }[] = [
  { href: "/", label: "EVENTS", exact: true },
  { href: "/events", label: "PAST", exact: true },
  { href: "/parlay", label: "PARLAY" },
  { href: "/ledger", label: "LEDGER" },
  { href: "/critics", label: "CRITICS" },
  { href: "/fighters", label: "FIGHTERS" },
  { href: "/accuracy", label: "ACCURACY" },
];

export default function Navbar() {
  const pathname = usePathname();

  // PAST is exact: an event page's path does not say whether it is past.
  const isActive = (href: string, exact = false) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  // Every link carries the 2px bottom border (transparent when inactive) so
  // the bar keeps one height whichever page is active.
  function navLinkClass(active: boolean) {
    return active
      ? "whitespace-nowrap border-b-2 pb-1 text-white border-ufc-red"
      : "whitespace-nowrap border-b-2 pb-1 border-transparent text-ufc-gray-2 hover:text-white hover:underline hover:underline-offset-4 transition-colors duration-fast ease-mech";
  }

  // Below lg the links get their own full-width row under the logo and the
  // LAST SYNC indicator: a 4-column grid below sm (two rows; seven links do
  // not fit in one 375 px row), one row from sm.
  return (
    <nav
      aria-label="Main"
      className="border-b-2 border-white px-4 sm:px-8 py-4 flex flex-wrap items-center gap-x-6 gap-y-3"
    >
      <Link
        href="/"
        className="font-display text-display-sm text-white"
      >
        UFC<span className="text-ufc-red">·</span>BC
      </Link>
      <div className="order-last lg:order-none basis-full lg:basis-auto grid grid-cols-4 justify-items-start gap-x-4 gap-y-2 sm:flex sm:gap-x-6 font-mono text-label-sm">
        {NAV_LINKS.map(({ href, label, exact }) => {
          const active = isActive(href, exact);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={navLinkClass(active)}
            >
              {label}
            </Link>
          );
        })}
      </div>
      <LastSync />
    </nav>
  );
}
