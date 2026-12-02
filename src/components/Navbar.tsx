"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useFreshness, scraperLine } from "@/components/FreshnessStrip";
import { STATE_BG, STATE_TEXT, ageLabel, parseSqliteUtc, type OverallState } from "@/lib/freshness";

/** "LAST SYNC · 2H AGO" text, state and per-scraper tooltip for the navbar. */
function useLastSync(): { text: string; state: OverallState; title: string } {
  const { status, error } = useFreshness();
  if (!status) {
    return {
      text: error ? "LAST SYNC · --" : "LAST SYNC · ...",
      state: "never",
      title: error ? "Status unavailable" : "Loading status",
    };
  }
  const now = parseSqliteUtc(status.generated_at) ?? new Date();
  const lines = status.scrapers.map((s) => scraperLine(s, status.generated_at));
  if (error) lines.push("(status refresh failed; showing the last known state)");
  const age = ageLabel(status.last_sync_at, now);
  return {
    text: age ? `LAST SYNC · ${age}` : "NEVER SYNCED",
    state: age ? status.overall : "never",
    title: lines.join("\n"),
  };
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
  const sync = useLastSync();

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
      <div
        data-last-sync
        data-state={sync.state}
        title={sync.title}
        className="ml-auto flex items-center gap-2 font-mono text-label-sm shrink-0 cursor-help"
      >
        <span aria-hidden className={`inline-block w-2 h-2 ${STATE_BG[sync.state]}`} />
        <span className={`whitespace-nowrap ${STATE_TEXT[sync.state]}`}>
          {sync.text}
        </span>
      </div>
    </nav>
  );
}
