"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import PageTitle from "@/components/PageTitle";
import Link from "next/link";
import EventRow from "@/components/EventRow";
import SectionRule from "@/components/SectionRule";
import { parseEventDate } from "@/lib/dates";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";

const PAGE_SIZE = 20;

interface MainEventResult {
  fight_id: number;
  fighter_a_id: number;
  fighter_b_id: number;
  winner_id: number | null;
  winner_name: string | null;
  method: string | null;
  round: number | null;
  time: string | null;
}

interface ArchiveEvent {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  fight_count: number;
  resolved_count: number;
  ai_correct: number;
  ai_total: number;
  main_event: string | null;
  main_event_result: MainEventResult | null;
}

interface ArchivePage {
  events: ArchiveEvent[];
  total: number;
  hasMore: boolean;
}

interface MonthGroup {
  key: string;
  label: string;
  events: ArchiveEvent[];
}

/** Groups events (already newest first) by local calendar month. */
function groupByMonth(events: ArchiveEvent[]): MonthGroup[] {
  const groups: MonthGroup[] = [];
  for (const e of events) {
    const d = parseEventDate(e.date);
    const key = d ? `${d.getFullYear()}-${d.getMonth()}` : "tba";
    const label = d
      ? d.toLocaleDateString("en-US", { month: "long", year: "numeric" }).toUpperCase()
      : "DATE TBA";
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.events.push(e);
    else groups.push({ key, label, events: [e] });
  }
  return groups;
}

/** "OSRIC BRAMBLEWOOD WINS · SUBMISSION R3 4:25", "DRAW", or null. */
function resultLineFor(r: MainEventResult | null): string | null {
  if (!r) return null;
  const how = [
    r.method ? r.method.toUpperCase() : null,
    r.round != null ? `R${r.round}` : null,
    r.time || null,
  ]
    .filter(Boolean)
    .join(" ");
  if (r.winner_id !== null && r.winner_name) {
    return how ? `${r.winner_name.toUpperCase()} WINS · ${how}` : `${r.winner_name.toUpperCase()} WINS`;
  }
  if (r.method === "Draw" || r.method === "No Contest") return how;
  return null;
}

async function fetchPage(offset: number): Promise<ArchivePage> {
  const res = await fetch(`/api/events/archive?limit=${PAGE_SIZE}&offset=${offset}`);
  if (!res.ok) throw new Error(`API returned ${res.status}`);
  const data = await res.json();
  return {
    events: Array.isArray(data.events) ? data.events : [],
    total: Number(data.total) || 0,
    hasMore: data.hasMore === true,
  };
}

export default function EventArchivePage() {
  const [events, setEvents] = useState<ArchiveEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  // Ignores responses from superseded requests (reload while loading more).
  const requestToken = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  // First row of the last page loaded, focused once it renders when the
  // LOAD MORE button goes away (otherwise focus stays on the button).
  const [focusEventId, setFocusEventId] = useState<number | null>(null);

  const load = useCallback(async () => {
    const token = ++requestToken.current;
    setLoading(true);
    setError(false);
    setMoreError(false);
    try {
      const page = await fetchPage(0);
      if (token !== requestToken.current) return;
      setEvents(page.events);
      setTotal(page.total);
      setHasMore(page.hasMore);
    } catch {
      if (token === requestToken.current) setError(true);
    } finally {
      if (token === requestToken.current) setLoading(false);
    }
  }, []);

  async function loadMore() {
    // aria-disabled (not disabled) while loading, so focus stays on the button.
    if (loadingMore) return;
    const token = ++requestToken.current;
    setLoadingMore(true);
    setMoreError(false);
    try {
      const page = await fetchPage(events.length);
      if (token !== requestToken.current) return;
      const seen = new Set(events.map((e) => e.id));
      const added = page.events.filter((e) => !seen.has(e.id));
      setEvents((prev) => {
        const known = new Set(prev.map((e) => e.id));
        return [...prev, ...page.events.filter((e) => !known.has(e.id))];
      });
      setTotal(page.total);
      setHasMore(page.hasMore);
      if (!page.hasMore && added.length > 0) setFocusEventId(added[0].id);
    } catch {
      if (token === requestToken.current) setMoreError(true);
    } finally {
      if (token === requestToken.current) setLoadingMore(false);
    }
  }

  useEffect(() => {
    if (focusEventId === null) return;
    listRef.current
      ?.querySelector<HTMLAnchorElement>(`a[href="/events/${focusEventId}"]`)
      ?.focus();
  }, [focusEventId]);

  useEffect(() => {
    // Data fetch on mount. The synchronous setLoading(true)/setError(false)
    // inside matches the initial state here, so it does not cascade a render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const header = (
    <>
      <PageTitle title="Past events" />
      <Link
        href="/"
        className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px] hover:text-white transition-colors duration-fast ease-mech"
      >
        ← EVENTS / PAST
      </Link>
      <div className="border-b border-ufc-border pt-3.5 pb-6">
        <div className="font-mono text-label-sm text-ufc-gold tracking-[2px]">
          ARCHIVE{!loading && !error ? ` · ${total} EVENTS` : ""}
        </div>
        <h1 className="font-display text-display-lg text-white mt-1.5">PAST EVENTS</h1>
      </div>
    </>
  );

  if (loading) {
    return (
      <div>
        {header}
        <div className="mt-9">
          <Skeleton kind="card" count={3} />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div>
        {header}
        <div className="mt-9">
          <ErrorState
            title="Couldn't load past events"
            body="The archive API returned an error."
            retry={load}
          />
        </div>
      </div>
    );
  }

  if (events.length === 0) {
    return (
      <div>
        {header}
        <EmptyState
          label="NO PAST EVENTS"
          title="Nothing in the archive yet"
          body="Events move here the day after they happen."
          cta={
            <Link
              href="/"
              className="font-mono text-label-md text-ufc-red tracking-[2px] hover:text-white transition-colors duration-fast ease-mech"
            >
              UPCOMING EVENTS →
            </Link>
          }
        />
      </div>
    );
  }

  const groups = groupByMonth(events);
  const rowIndex = new Map(events.map((e, i) => [e.id, i + 1]));

  return (
    <div ref={listRef}>
      {header}

      {groups.map((g) => (
        <section key={g.key} aria-label={g.label}>
          <SectionRule
            title={g.label}
            color="gray"
            meta={`${g.events.length} ${g.events.length === 1 ? "EVENT" : "EVENTS"}`}
          />
          {g.events.map((e) => (
            <EventRow
              key={e.id}
              variant="past"
              index={rowIndex.get(e.id) ?? 0}
              id={e.id}
              name={e.name}
              date={e.date}
              venue={e.venue}
              location={e.location}
              main_event={e.main_event}
              fight_count={e.fight_count}
              resultLine={resultLineFor(e.main_event_result)}
              aiCorrect={e.ai_correct}
              aiTotal={e.ai_total}
            />
          ))}
        </section>
      ))}

      <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
        {hasMore && (
          <button
            type="button"
            onClick={loadMore}
            aria-disabled={loadingMore}
            className="font-display text-display-sm text-white border-2 border-white px-6 py-3 transition-colors duration-fast ease-mech hover:border-ufc-red hover:text-ufc-red aria-disabled:opacity-50 aria-disabled:cursor-wait aria-disabled:hover:border-white aria-disabled:hover:text-white"
          >
            {loadingMore ? "LOADING..." : "LOAD MORE"}
          </button>
        )}
        <span className="font-mono text-label-sm text-ufc-gray-2" aria-live="polite">
          SHOWING {events.length} OF {total}
        </span>
        {moreError && (
          <span className="font-mono text-label-sm text-ufc-red" role="alert">
            COULDN&apos;T LOAD MORE. TRY AGAIN.
          </span>
        )}
      </div>
    </div>
  );
}
