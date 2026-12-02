"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import FighterPhoto from "@/components/FighterPhoto";
import SectionRule from "@/components/SectionRule";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { formatEventDate } from "@/lib/dates";

interface FighterCard {
  id: number;
  name: string;
  photo_url: string | null;
  record: string;
}

interface FightCard {
  bout_order: number;
  weight_class: string | null;
  fighter_a: FighterCard;
  fighter_b: FighterCard;
}

interface EventGroup {
  id: number;
  name: string;
  date: string;
  venue: string | null;
  location: string | null;
  fights: FightCard[];
}

interface SearchFighter extends FighterCard {
  nickname: string | null;
  weight_class: string | null;
}

interface SearchResult {
  fighters: SearchFighter[];
  total: number;
  weight_classes: { name: string; count: number }[];
}

type Scope = "upcoming" | "all";
type Sort = "name" | "record" | "winpct" | "recent";

interface Filters {
  q: string;
  weightClass: string;
  scope: Scope;
  sort: Sort;
}

const SORT_LABELS: Record<Sort, string> = {
  name: "NAME A-Z",
  record: "MOST WINS",
  winpct: "WIN %",
  recent: "LAST FOUGHT",
};
const DEFAULT_FILTERS: Filters = { q: "", weightClass: "", scope: "upcoming", sort: "name" };
const DEBOUNCE_MS = 250;
const SEARCH_LIMIT = 200;
const MAX_QUERY = 100;
const MAX_WEIGHT_CLASS = 60;

function filtersFrom(params: { get(name: string): string | null }): Filters {
  const sort = params.get("sort");
  return {
    q: (params.get("q") ?? "").trim().slice(0, MAX_QUERY),
    weightClass: (params.get("weightClass") ?? "").trim().slice(0, MAX_WEIGHT_CLASS),
    scope: params.get("scope") === "all" ? "all" : "upcoming",
    sort: sort && sort in SORT_LABELS ? (sort as Sort) : "name",
  };
}

/** Query string for the page URL; defaults are left out. */
function pageQuery(f: Filters): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.weightClass) p.set("weightClass", f.weightClass);
  if (f.scope !== DEFAULT_FILTERS.scope) p.set("scope", f.scope);
  if (f.sort !== DEFAULT_FILTERS.sort) p.set("sort", f.sort);
  return p.toString();
}

function apiQuery(f: Filters): string {
  const p = new URLSearchParams({ scope: f.scope, sort: f.sort, limit: String(SEARCH_LIMIT) });
  if (f.q) p.set("q", f.q);
  if (f.weightClass) p.set("weightClass", f.weightClass);
  return p.toString();
}

/**
 * Writes the filters to the address bar without a navigation. Next.js syncs
 * history.replaceState with useSearchParams, so the page re-renders from it.
 */
function replaceUrl(f: Filters) {
  const qs = pageQuery(f);
  const url = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
  if (url !== `${window.location.pathname}${window.location.search}`) {
    window.history.replaceState(null, "", url);
  }
}

function formatDate(d: string) {
  return formatEventDate(d, { year: true });
}

function FighterTile({ f, meta }: { f: FighterCard; meta?: string | null }) {
  return (
    <Link
      href={`/fighters/${f.id}`}
      className="fighter-tile group relative flex flex-col border border-ufc-border-soft bg-ufc-dark hover:border-ufc-red hover:z-10 hover:scale-[1.06] hover:shadow-[0_12px_30px_rgba(0,0,0,0.6)] transition-all duration-fast ease-out-mech"
    >
      <div className="aspect-[3/4] overflow-hidden bg-ufc-darker">
        <FighterPhoto src={f.photo_url} alt={f.name} />
      </div>
      <div className="px-3 py-2 border-t border-ufc-border-soft">
        <p className="font-display text-display-sm text-white uppercase group-hover:text-ufc-red transition-colors duration-fast ease-mech line-clamp-2">
          {f.name}
        </p>
        <p className="font-mono text-label-sm text-ufc-gray-2 mt-1">
          {f.record}
        </p>
        {meta && (
          <p className="font-mono text-label-sm text-ufc-gray-1 uppercase mt-1 truncate">{meta}</p>
        )}
      </div>
    </Link>
  );
}

const GRID = "grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3";

function TileSkeleton() {
  return (
    <div className={`${GRID} [&>div]:contents`}>
      <Skeleton kind="tile" count={12} />
    </div>
  );
}

function PageHeader({ scope }: { scope: Scope }) {
  return (
    <div className="flex justify-between items-end gap-4 border-b border-ufc-border pb-3 mb-6">
      <div>
        <div className="font-mono text-label-sm text-ufc-gray-2">
          [ ROSTER ]
        </div>
        <h1 className="font-display text-display-lg text-white mt-1">
          FIGHTERS
        </h1>
      </div>
      <div className="font-mono text-label-sm text-ufc-gray-2 text-right">
        {scope === "upcoming" ? (
          <>ALL FIGHTERS<br />ON UPCOMING CARDS</>
        ) : (
          <>EVERY FIGHTER<br />IN DATABASE</>
        )}
      </div>
    </div>
  );
}

const TOGGLE_BASE =
  "font-mono text-label-md uppercase px-3 py-2 border transition-colors duration-fast ease-mech";
const TOGGLE_ON = "bg-white border-white text-ufc-black";
const TOGGLE_OFF = "border-ufc-border text-ufc-gray-1 hover:text-white hover:border-white";

function GroupedFighters({ events }: { events: EventGroup[] }) {
  return (
    <>
      {events.map((ev) => {
        const fighters: FighterCard[] = [];
        const seen = new Set<number>();
        for (const fight of ev.fights) {
          for (const f of [fight.fighter_a, fight.fighter_b]) {
            if (!seen.has(f.id)) {
              seen.add(f.id);
              fighters.push(f);
            }
          }
        }
        if (fighters.length === 0) return null;

        return (
          <section key={ev.id} className="mb-12">
            <div className="section-rule">
              <div className="section-rule-line" />
              <div className="text-center px-2">
                <div className="font-display text-display-md text-white uppercase leading-none">
                  {ev.name}
                </div>
                <div className="font-mono text-label-sm uppercase text-ufc-gray-2 mt-1">
                  {formatDate(ev.date)}
                  {ev.venue ? ` · ${ev.venue}` : ""}
                </div>
              </div>
              <div className="section-rule-line" />
            </div>

            <div className={GRID}>
              {fighters.map((f) => (
                <FighterTile key={f.id} f={f} />
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

function FightersBrowser() {
  const searchParams = useSearchParams();
  // The URL is the source of truth for the applied filters.
  const filters = filtersFrom(searchParams);
  const { q, weightClass, scope, sort } = filters;
  const isDefault = pageQuery(filters) === "";
  const searchKey = apiQuery(filters);

  // The search box runs ahead of the URL by the debounce delay. When the URL
  // query changes from elsewhere (a link, the Navbar), adopt it, unless it is
  // just what the box already says without surrounding spaces.
  const [text, setText] = useState(q);
  const [syncedQ, setSyncedQ] = useState(q);
  if (q !== syncedQ) {
    setSyncedQ(q);
    if (text.trim() !== q) setText(q);
  }

  useEffect(() => {
    const next = text.trim().slice(0, MAX_QUERY);
    if (next === q) return;
    const timer = setTimeout(() => replaceUrl({ q: next, weightClass, scope, sort }), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, q, weightClass, scope, sort]);

  const [reloadToken, setReloadToken] = useState(0);

  // Search results (also the weight class chips), keyed by their query so a
  // stale response is shown dimmed until the current one arrives.
  const [search, setSearch] = useState<{ key: string; data: SearchResult | null; error: boolean } | null>(
    null
  );
  useEffect(() => {
    const ctrl = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/fighters/search?${searchKey}`, { signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as SearchResult;
        setSearch({ key: searchKey, data, error: false });
      } catch (err) {
        if (ctrl.signal.aborted) return;
        console.error("fighter search failed:", err);
        setSearch((prev) => ({ key: searchKey, data: prev?.data ?? null, error: true }));
      }
    })();
    return () => ctrl.abort();
  }, [searchKey, reloadToken]);

  // Upcoming cards for the grouped default view.
  const [groups, setGroups] = useState<{ events: EventGroup[] | null; error: boolean; token: number } | null>(
    null
  );
  const needGroups = isDefault && (groups === null || groups.token !== reloadToken);
  useEffect(() => {
    if (!needGroups) return;
    const ctrl = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/fighters", { signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        setGroups({ events: Array.isArray(data) ? data : [], error: false, token: reloadToken });
      } catch (err) {
        if (ctrl.signal.aborted) return;
        console.error("loadFighters failed:", err);
        setGroups({ events: null, error: true, token: reloadToken });
      }
    })();
    return () => ctrl.abort();
  }, [needGroups, reloadToken]);

  function update(patch: Partial<Filters>) {
    replaceUrl({ ...filters, q: text.trim().slice(0, MAX_QUERY), ...patch });
  }

  function clearFilters() {
    setText("");
    replaceUrl(DEFAULT_FILTERS);
  }

  const retry = () => setReloadToken((n) => n + 1);

  const searchData = search?.data ?? null;
  const searchCurrent = search?.key === searchKey;
  const searchLoading = !searchCurrent;
  const searchError = searchCurrent && search?.error === true;

  const chips = [...(searchData?.weight_classes ?? [])];
  if (weightClass && !chips.some((c) => c.name.toLowerCase() === weightClass.toLowerCase())) {
    chips.push({ name: weightClass, count: 0 });
  }

  let status = "";
  if (!isDefault && searchCurrent && searchData && !searchError) {
    status = `${searchData.total} ${searchData.total === 1 ? "fighter" : "fighters"} found`;
  }

  let results: ReactNode;
  if (isDefault) {
    const groupsCurrent = groups !== null && groups.token === reloadToken;
    if (!groupsCurrent) {
      results = <TileSkeleton />;
    } else if (groups.error || !groups.events) {
      results = (
        <ErrorState title="Couldn't load fighters" body="The fighters API returned an error." retry={retry} />
      );
    } else if (groups.events.every((ev) => ev.fights.length === 0)) {
      results = (
        <EmptyState
          label="NO FIGHTERS"
          title="No fighters on upcoming cards"
          body="Run the event scraper, or show all fighters in the database."
          cta={
            <button type="button" onClick={() => update({ scope: "all" })} className={`${TOGGLE_BASE} ${TOGGLE_OFF}`}>
              Show all fighters
            </button>
          }
        />
      );
    } else {
      results = <GroupedFighters events={groups.events} />;
    }
  } else if (searchError) {
    results = <ErrorState title="Search failed" body="The fighter search API returned an error." retry={retry} />;
  } else if (!searchData) {
    results = <TileSkeleton />;
  } else if (searchCurrent && searchData.total === 0) {
    results = (
      <EmptyState
        label="NO MATCHES"
        title="No fighters match"
        body={
          q
            ? `Nothing found for "${q}" ${scope === "upcoming" ? "on upcoming cards" : "with these filters"}.`
            : "No fighters with these filters."
        }
        cta={
          <div className="flex flex-wrap justify-center gap-2">
            {scope === "upcoming" && (
              <button
                type="button"
                onClick={() => update({ scope: "all" })}
                className={`${TOGGLE_BASE} ${TOGGLE_ON}`}
              >
                Search all fighters
              </button>
            )}
            <button type="button" onClick={clearFilters} className={`${TOGGLE_BASE} ${TOGGLE_OFF}`}>
              Clear filters
            </button>
          </div>
        }
      />
    );
  } else {
    const shown = searchData.fighters.length;
    const meta =
      searchData.total > shown
        ? `SHOWING ${shown} OF ${searchData.total}`
        : `${searchData.total} ${searchData.total === 1 ? "FIGHTER" : "FIGHTERS"}`;
    results = (
      <section aria-busy={searchLoading} className={searchLoading ? "opacity-60" : undefined}>
        <SectionRule title={q ? "RESULTS" : "FIGHTERS"} color="gray" meta={meta} />
        <div className={GRID}>
          {searchData.fighters.map((f) => (
            <FighterTile key={f.id} f={f} meta={f.weight_class} />
          ))}
        </div>
      </section>
    );
  }

  return (
    <div>
      <PageHeader scope={scope} />

      <div className="border border-ufc-border bg-ufc-dark p-4 mb-8 flex flex-col gap-4">
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto_auto] gap-4 md:items-end">
          <div className="min-w-0">
            <label htmlFor="fighter-search" className="block font-mono text-label-sm text-ufc-gray-2 mb-1">
              SEARCH
            </label>
            <input
              id="fighter-search"
              type="search"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") update({});
              }}
              placeholder="NAME OR NICKNAME"
              autoComplete="off"
              spellCheck={false}
              maxLength={MAX_QUERY}
              className="w-full min-w-0 bg-ufc-darker border border-ufc-border text-white font-mono text-body px-3 py-2 placeholder:text-ufc-gray-2 focus:border-ufc-gold"
            />
          </div>
          <div role="group" aria-labelledby="fighter-scope-label" className="min-w-0">
            <div id="fighter-scope-label" className="font-mono text-label-sm text-ufc-gray-2 mb-1">
              SHOW
            </div>
            <div className="flex">
              {(["upcoming", "all"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={scope === s}
                  onClick={() => update({ scope: s })}
                  className={`${TOGGLE_BASE} flex-1 md:flex-none whitespace-nowrap ${scope === s ? TOGGLE_ON : TOGGLE_OFF} ${s === "all" ? "-ml-px" : ""}`}
                >
                  {s === "upcoming" ? "Upcoming cards" : "All fighters"}
                </button>
              ))}
            </div>
          </div>
          <div className="min-w-0">
            <label htmlFor="fighter-sort" className="block font-mono text-label-sm text-ufc-gray-2 mb-1">
              SORT
            </label>
            <select
              id="fighter-sort"
              value={sort}
              onChange={(e) => update({ sort: e.target.value as Sort })}
              className="w-full md:w-auto bg-ufc-darker border border-ufc-border text-white font-mono text-label-md uppercase px-3 py-2 focus:border-ufc-gold"
            >
              {(Object.keys(SORT_LABELS) as Sort[]).map((s) => (
                <option key={s} value={s}>
                  {SORT_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div role="group" aria-label="Weight class" className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={!weightClass}
            onClick={() => update({ weightClass: "" })}
            className={`font-mono text-label-sm uppercase px-2 py-1 border transition-colors duration-fast ease-mech ${
              !weightClass ? "bg-ufc-red border-ufc-red text-white" : TOGGLE_OFF
            }`}
          >
            All divisions
          </button>
          {chips.map((c) => {
            const on = c.name.toLowerCase() === weightClass.toLowerCase();
            return (
              <button
                key={c.name}
                type="button"
                aria-pressed={on}
                onClick={() => update({ weightClass: on ? "" : c.name })}
                className={`font-mono text-label-sm uppercase px-2 py-1 border transition-colors duration-fast ease-mech ${
                  on ? "bg-ufc-red border-ufc-red text-white" : TOGGLE_OFF
                } ${!on && c.count === 0 ? "opacity-50" : ""}`}
              >
                {c.name}
                <span className={`ml-1 tabular-nums ${on ? "text-white" : "text-ufc-gray-2"}`}>{c.count}</span>
              </button>
            );
          })}
        </div>
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>

      {results}
    </div>
  );
}

export default function FightersIndexPage() {
  // useSearchParams needs a Suspense boundary so the shell can prerender.
  return (
    <Suspense
      fallback={
        <div>
          <PageHeader scope="upcoming" />
          <TileSkeleton />
        </div>
      }
    >
      <FightersBrowser />
    </Suspense>
  );
}
