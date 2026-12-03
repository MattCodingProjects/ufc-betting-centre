"use client";

import { Suspense, useEffect, useRef, useState, type KeyboardEvent } from "react";
import PageTitle from "@/components/PageTitle";
import { useSearchParams } from "next/navigation";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import CriticLeaderboard from "@/components/CriticLeaderboard";
import { formatEventDate } from "@/lib/dates";

interface FightSummary {
  id: number;
  fighter_a_name: string;
  fighter_b_name: string;
  fighter_a_id: number;
  fighter_b_id: number;
  winner_id?: number | null;
  result_method?: string | null;
  result_round?: number | null;
  result_time?: string | null;
}

interface PredictionData {
  fight_id: number;
  source_name: string;
  picked_fighter_id: number;
}

interface EventOption {
  id: number;
  name: string;
  date: string;
  past?: boolean;
}

interface CardData {
  event: { id: number; name: string; date: string; isPast: boolean } | null;
  fights: FightSummary[];
  predictions: PredictionData[];
  critics: string[];
}

type View = "matrix" | "leaderboard";

function formatDate(d: string) {
  return formatEventDate(d);
}

function parseEventParam(raw: string | null): number | null {
  if (!raw || !/^[1-9]\d*$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Writes the query string without a server round trip. Next syncs
 * useSearchParams with the native history API, so the page re-renders from
 * the new URL.
 */
function setQuery(update: Record<string, string | null>, mode: "push" | "replace") {
  const params = new URLSearchParams(window.location.search);
  for (const [key, value] of Object.entries(update)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  const qs = params.toString();
  const url = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
  if (mode === "push") window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}

/**
 * Scrolls a chip's strip sideways (never the page) so the whole chip shows,
 * with a little of its neighbour as a hint that the row scrolls.
 */
function revealChip(chip: HTMLElement) {
  const strip = chip.parentElement;
  if (!strip || strip.scrollWidth <= strip.clientWidth) return;
  const s = strip.getBoundingClientRect();
  const c = chip.getBoundingClientRect();
  const pad = 16;
  if (c.left < s.left) strip.scrollLeft -= s.left - c.left + pad;
  else if (c.right > s.right) strip.scrollLeft += c.right - s.right + pad;
}

/** The words behind a teal header name: WINNER, or CONSENSUS before a result. */
function SideTag({ show, winner }: { show: boolean; winner: boolean }) {
  if (!show) return null;
  return (
    <span className="block font-mono text-label-sm text-ufc-teal tracking-[2px]" data-testid="side-tag">
      <span className="sr-only"> (</span>
      {winner ? "WINNER" : "CONSENSUS"}
      <span className="sr-only">)</span>
    </span>
  );
}

/** A small colour square for the key; the words beside it carry the meaning. */
function Swatch({ className }: { className: string }) {
  return <span aria-hidden="true" className={`inline-block w-2.5 h-2.5 shrink-0 ${className}`} />;
}

/**
 * Visible key for the matrix colours. Teal and red mean the left and right
 * fighter here, but WITH AI and VS AI on a fight page, so every colour is
 * also spelled out in words (and the header names carry a CONSENSUS or
 * WINNER tag).
 */
function MatrixKey({ results }: { results: boolean }) {
  const item = "flex items-center gap-1.5";
  return (
    <div className="mb-5 border border-ufc-border-soft px-3 py-2" data-testid="matrix-key">
      <h3 className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px] font-normal">HOW TO READ THE MATRIX</h3>
      <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5 font-mono text-label-sm text-ufc-gray-1">
        {results ? (
          <>
            <li className={item}>
              <span aria-hidden="true" className="text-ufc-teal font-bold">✓</span>
              <span>
                <span className="text-ufc-teal">TEAL NAME</span>: RIGHT PICK
              </span>
            </li>
            <li className={item}>
              <span aria-hidden="true" className="text-ufc-red font-bold">✗</span>
              <span>GREY NAME: WRONG PICK</span>
            </li>
            <li className={item}>
              <Swatch className="bg-ufc-teal" />
              <span>TEAL HEADER NAME: THE WINNER</span>
            </li>
          </>
        ) : (
          <>
            <li className={item}>
              <Swatch className="bg-ufc-teal" />
              <span>TEAL PICK: LEFT FIGHTER</span>
            </li>
            <li className={item}>
              <Swatch className="bg-ufc-red" />
              <span>RED PICK: RIGHT FIGHTER</span>
            </li>
            <li className={item}>
              <Swatch className="bg-ufc-teal" />
              <span>TEAL HEADER NAME: CRITICS&apos; CONSENSUS PICK</span>
            </li>
          </>
        )}
        <li className={item}>
          <span aria-hidden="true" className="inline-flex shrink-0">
            <Swatch className="bg-ufc-teal" />
            <Swatch className="bg-ufc-red" />
          </span>
          <span>BAR: HOW MANY CRITICS PICKED EACH SIDE (LEFT, RIGHT)</span>
        </li>
      </ul>
      <p className="mt-1.5 font-mono text-label-sm text-ufc-gray-2">
        ON A FIGHT PAGE TEAL AND RED MEAN WITH AI AND VS AI, WRITTEN UNDER EACH PICK.
      </p>
    </div>
  );
}

function resultLabel(f: FightSummary): string | null {
  if (!f.result_method) return null;
  const parts = [f.result_method.toUpperCase()];
  if (f.result_round) parts.push(`R${f.result_round}${f.result_time ? ` ${f.result_time}` : ""}`);
  return parts.join(" · ");
}

const TABS: { id: View; label: string }[] = [
  { id: "matrix", label: "MATRIX" },
  { id: "leaderboard", label: "LEADERBOARD" },
];

function PageHeader() {
  return (
    <div className="flex justify-between items-end border-b border-ufc-border pb-3.5 mb-6">
      <PageTitle title="Critics" />
      <div>
        <div className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px]">
          [ CONSENSUS ]
        </div>
        <h1 className="font-display text-display-lg text-white mt-1">
          CRITICS HUB
        </h1>
      </div>
      <div className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px] text-right">
        EXPERT PICKS<br />SIDE BY SIDE
      </div>
    </div>
  );
}

function ViewTabs({ view }: { view: View }) {
  function select(next: View) {
    if (next === view) return;
    setQuery({ view: next === "matrix" ? null : next }, "push");
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    const i = TABS.findIndex((t) => t.id === view);
    let next: (typeof TABS)[number];
    if (e.key === "ArrowRight") next = TABS[(i + 1) % TABS.length];
    else if (e.key === "ArrowLeft") next = TABS[(i + TABS.length - 1) % TABS.length];
    else if (e.key === "Home") next = TABS[0];
    else if (e.key === "End") next = TABS[TABS.length - 1];
    else return;
    e.preventDefault();
    select(next.id);
    document.getElementById(`critics-tab-${next.id}`)?.focus();
  }

  return (
    <div role="tablist" aria-label="Critics view" className="flex mb-6 border-b border-ufc-border">
      {TABS.map((t) => {
        const active = t.id === view;
        return (
          <button
            key={t.id}
            id={`critics-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls="critics-panel"
            tabIndex={active ? 0 : -1}
            onClick={() => select(t.id)}
            onKeyDown={onKeyDown}
            className={`-mb-px px-4 py-2.5 font-mono text-label-md tracking-[2px] border-b-2 transition-colors duration-fast ease-mech ${
              active
                ? "border-ufc-red text-white"
                : "border-transparent text-ufc-gray-1 hover:text-white"
            }`}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

function CriticsHub() {
  const searchParams = useSearchParams();
  const view: View = searchParams.get("view") === "leaderboard" ? "leaderboard" : "matrix";
  const eventParam = parseEventParam(searchParams.get("event"));

  return (
    <div>
      <PageHeader />
      <ViewTabs view={view} />
      <div
        id="critics-panel"
        role="tabpanel"
        aria-labelledby={`critics-tab-${view}`}
      >
        {view === "leaderboard" ? <CriticLeaderboard /> : <MatrixView eventParam={eventParam} />}
      </div>
    </div>
  );
}

function MatrixView({ eventParam }: { eventParam: number | null }) {
  // Event list: upcoming cards, plus recent past cards when the archive
  // API is available. Null until the upcoming list has loaded.
  const [events, setEvents] = useState<EventOption[] | null>(null);
  const [eventsFailed, setEventsFailed] = useState(false);
  const [eventsAttempt, setEventsAttempt] = useState(0);

  // The loaded card, tagged with the request it answers; a card is only
  // shown while it matches the selected event, so a slow response for a
  // previous chip can never replace the current one.
  const [card, setCard] = useState<{ key: string; data: CardData } | null>(null);
  const [failure, setFailure] = useState<{ key: string; notFound: boolean } | null>(null);
  const [cardAttempt, setCardAttempt] = useState(0);
  const requestToken = useRef(0);
  const chipStrip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const [upcomingRes, pastRes] = await Promise.all([
          fetch("/api/events", { signal }),
          fetch("/api/events/archive?limit=10", { signal }).catch(() => null),
        ]);
        if (!upcomingRes.ok) throw new Error(`HTTP ${upcomingRes.status}`);
        const upcoming: unknown = await upcomingRes.json();
        let past: unknown = [];
        if (pastRes?.ok) {
          const body: unknown = await pastRes.json().catch(() => null);
          past = Array.isArray(body) ? body : (body as { events?: unknown } | null)?.events ?? [];
        }
        if (signal.aborted) return;
        const list: EventOption[] = Array.isArray(upcoming) ? (upcoming as EventOption[]) : [];
        const seen = new Set(list.map((e) => e.id));
        const pastList = (Array.isArray(past) ? (past as EventOption[]) : [])
          .filter((e) => !seen.has(e.id))
          .map((e) => ({ id: e.id, name: e.name, date: e.date, past: true }));
        setEvents([...list, ...pastList]);
        setEventsFailed(false);
      } catch {
        if (!signal.aborted) setEventsFailed(true);
      }
    }
    load();
    return () => controller.abort();
  }, [eventsAttempt]);

  const selectedEventId = eventParam ?? events?.[0]?.id ?? null;
  const requestKey = selectedEventId === null ? null : `${selectedEventId}:${cardAttempt}`;

  useEffect(() => {
    if (selectedEventId === null || requestKey === null) return;
    const mine = ++requestToken.current;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && mine === requestToken.current;
    fetch(`/api/predictions/${selectedEventId}`, { signal: controller.signal })
      .then(async (res) => {
        if (res.status === 404) {
          if (current()) setFailure({ key: requestKey, notFound: true });
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!current()) return;
        setCard({
          key: requestKey,
          data: {
            event: data?.event ?? null,
            fights: Array.isArray(data?.fights) ? data.fights : [],
            predictions: Array.isArray(data?.predictions) ? data.predictions : [],
            critics: Array.isArray(data?.critics) ? data.critics : [],
          },
        });
      })
      .catch(() => {
        if (current()) setFailure({ key: requestKey, notFound: false });
      });
    return () => controller.abort();
  }, [selectedEventId, requestKey]);

  // On a phone the chips are one scrolling row: bring the selected one into
  // view on load, and a chip fully into view when it takes focus (browsers
  // leave a half-visible focused chip where it is).
  const chipCount = events?.length ?? 0;
  useEffect(() => {
    const strip = chipStrip.current;
    const chip =
      selectedEventId === null
        ? null
        : strip?.querySelector<HTMLElement>(`[data-event-id="${selectedEventId}"]`);
    if (chip) revealChip(chip);
  }, [selectedEventId, chipCount]);

  function selectEvent(id: number) {
    if (id === selectedEventId) return;
    setQuery({ event: String(id) }, "replace");
  }

  function retry() {
    if (eventsFailed) {
      setEventsFailed(false);
      setEventsAttempt((n) => n + 1);
    } else {
      setCardAttempt((n) => n + 1);
    }
  }

  const loaded = card && card.key === requestKey ? card.data : null;
  const cardFailure = failure && failure.key === requestKey ? failure : null;

  // A deep-linked event that is not in the list (an older card) still gets a chip.
  const chips: EventOption[] = events ? [...events] : [];
  if (
    loaded?.event &&
    selectedEventId !== null &&
    !chips.some((e) => e.id === selectedEventId)
  ) {
    chips.push({
      id: loaded.event.id,
      name: loaded.event.name,
      date: loaded.event.date,
      past: loaded.event.isPast,
    });
  }

  const fights = loaded?.fights ?? [];
  const predictions = loaded?.predictions ?? [];
  const critics = loaded?.critics ?? [];
  const selectedEvent =
    loaded?.event ?? chips.find((e) => e.id === selectedEventId) ?? null;
  const decided = fights.filter((f) => f.winner_id != null);
  const showResults = decided.length > 0;

  function pickOf(fight: FightSummary, criticName: string): PredictionData | undefined {
    return predictions.find((p) => p.fight_id === fight.id && p.source_name === criticName);
  }

  function getCriticPick(fight: FightSummary, criticName: string): "A" | "B" | null {
    const pred = pickOf(fight, criticName);
    if (!pred) return null;
    return pred.picked_fighter_id === fight.fighter_a_id ? "A" : "B";
  }

  function getConsensus(
    fight: FightSummary
  ): { winner: "A" | "B" | "split"; aCount: number; bCount: number } {
    const fightPreds = predictions.filter((p) => p.fight_id === fight.id);
    const aCount = fightPreds.filter(
      (p) => p.picked_fighter_id === fight.fighter_a_id
    ).length;
    const bCount = fightPreds.length - aCount;
    if (aCount > bCount) return { winner: "A", aCount, bCount };
    if (bCount > aCount) return { winner: "B", aCount, bCount };
    return { winner: "split", aCount, bCount };
  }

  // Per-critic record on this card's decided fights, best first.
  const scorecard = showResults
    ? critics
        .map((name) => {
          let picks = 0;
          let correct = 0;
          for (const f of decided) {
            const p = pickOf(f, name);
            if (!p) continue;
            picks++;
            if (p.picked_fighter_id === f.winner_id) correct++;
          }
          return { name, picks, correct };
        })
        .filter((s) => s.picks > 0)
        .sort((a, b) => b.correct / b.picks - a.correct / a.picks || b.picks - a.picks || a.name.localeCompare(b.name))
    : [];

  const loading =
    !eventsFailed && (events === null || (selectedEventId !== null && !loaded && !cardFailure));

  const cardStatus = loading
    ? "Loading critic picks"
    : loaded?.event
      ? `Showing ${loaded.event.name}: ${critics.length} ${critics.length === 1 ? "critic" : "critics"}, ${fights.length} ${fights.length === 1 ? "fight" : "fights"}`
      : "";

  return (
    <div data-loaded-event={loaded?.event?.id ?? undefined}>
      <p role="status" className="sr-only">
        {cardStatus}
      </p>
      {chips.length > 0 && (
        // Phones: one row that scrolls sideways (the chips stay buttons, so
        // Tab reaches each and scrolls it into view); wider screens wrap.
        <div
          ref={chipStrip}
          role="group"
          aria-label="Event"
          className="mb-8 flex flex-nowrap sm:flex-wrap gap-2 overflow-x-auto sm:overflow-visible -mx-1 px-1 py-1 sm:m-0 sm:p-0"
          data-testid="event-chips"
        >
          {chips.map((ev) => {
            const active = ev.id === selectedEventId;
            return (
              <button
                key={ev.id}
                data-event-id={ev.id}
                type="button"
                aria-pressed={active}
                onClick={() => selectEvent(ev.id)}
                onFocus={(e) => revealChip(e.currentTarget)}
                className={`group shrink-0 max-w-[15rem] sm:max-w-full text-left px-4 py-2 font-mono text-label-sm tracking-[2px] border transition-colors duration-fast ease-mech ${
                  active
                    ? "bg-ufc-red-deep border-ufc-red-deep text-white"
                    : "border-ufc-border text-ufc-gray-1 hover:border-white hover:text-white"
                }`}
              >
                <span className="block font-bold truncate sm:whitespace-normal">{ev.name.toUpperCase()}</span>
                <span
                  className={`block text-label-sm ${
                    active ? "" : "text-ufc-gray-2 group-hover:text-white"
                  }`}
                >
                  {ev.past ? "RESULTS · " : ""}
                  {formatDate(ev.date)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {eventsFailed ? (
        <ErrorState
          title="Couldn't load critics"
          body="The events API returned an error."
          retry={retry}
        />
      ) : loading ? (
        <div className="py-8">
          <Skeleton kind="card" count={3} />
        </div>
      ) : cardFailure?.notFound ? (
        <EmptyState
          label="EVENT NOT FOUND"
          title="No such card"
          body="That event is not in the database. Pick a card above."
        />
      ) : cardFailure ? (
        <ErrorState
          title="Couldn't load critics"
          body="The predictions API returned an error."
          retry={retry}
        />
      ) : selectedEventId === null ? (
        <EmptyState
          label="NO EVENTS"
          title="No cards to compare"
          body="Pull the latest scrape from the Refresh button on the events page to populate."
        />
      ) : fights.length === 0 ? (
        <EmptyState
          label="NO FIGHTS"
          title="No fights on this card"
          body="The bouts for this event haven't been scraped yet."
        />
      ) : critics.length === 0 ? (
        <EmptyState
          label="NO CRITIC PREDICTIONS YET"
          title="The roster is empty"
          body="Run the analysis pipeline to populate predictions for the next event."
        />
      ) : (
        <>
          {selectedEvent && (
            <div className="section-rule">
              <div className="section-rule-line-gold" />
              <div className="text-center px-2">
                <h2 className="font-display text-display-sm text-white tracking-wide uppercase leading-none">
                  {selectedEvent.name}
                </h2>
                <div className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px] mt-1">
                  {showResults ? "RESULTS · " : ""}
                  {critics.length} CRITIC{critics.length === 1 ? "" : "S"} ·{" "}
                  {fights.length} FIGHT{fights.length === 1 ? "" : "S"}
                </div>
              </div>
              <div className="section-rule-line-gold" />
            </div>
          )}

          {scorecard.length > 0 && (
            <div className="mb-5">
              <div className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px] mb-2">
                CRITIC SCORECARD · {decided.length} DECIDED
              </div>
              <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 border-t border-l border-ufc-border-soft">
                {scorecard.map((s) => {
                  const rate = s.correct / s.picks;
                  return (
                    <li
                      key={s.name}
                      className="px-3 py-2 border-r border-b border-ufc-border-soft min-w-0"
                    >
                      <div className="font-mono text-label-sm text-ufc-gray-2 truncate">
                        {s.name.toUpperCase()}
                      </div>
                      <div className="flex items-baseline gap-2 mt-0.5">
                        <span
                          className={`font-display text-display-sm ${
                            rate >= 0.6 ? "text-ufc-teal" : rate < 0.5 ? "text-ufc-red" : "text-white"
                          }`}
                        >
                          {Math.round(rate * 100)}%
                        </span>
                        <span className="font-mono text-label-sm text-ufc-gray-1 tabular-nums">
                          {s.correct}/{s.picks}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <MatrixKey results={showResults} />

          <div className="space-y-5">
            {fights.map((fight) => {
              const consensus = getConsensus(fight);
              const total = consensus.aCount + consensus.bCount;
              const aPct = total ? (consensus.aCount / total) * 100 : 50;
              const bPct = total ? (consensus.bCount / total) * 100 : 50;
              const winnerSide: "A" | "B" | null =
                fight.winner_id == null
                  ? null
                  : fight.winner_id === fight.fighter_a_id
                    ? "A"
                    : fight.winner_id === fight.fighter_b_id
                      ? "B"
                      : null;
              const result = resultLabel(fight);
              // Past fights colour the winner; upcoming fights the consensus side.
              const highlight = winnerSide ?? (fight.winner_id == null ? consensus.winner : null);
              const nameClass = (side: "A" | "B") =>
                highlight === side
                  ? "text-ufc-teal"
                  : winnerSide
                    ? "text-ufc-gray-1"
                    : "text-white";

              return (
                <div
                  key={fight.id}
                  className="border border-ufc-border bg-ufc-dark"
                >
                  {/* Matchup header */}
                  <h3 className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-3 border-b border-ufc-border-soft">
                    <span
                      className={`text-right font-display text-display-sm tracking-wide uppercase ${nameClass("A")}`}
                    >
                      {fight.fighter_a_name}
                      <SideTag show={highlight === "A"} winner={winnerSide !== null} />
                    </span>
                    <span className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px]">
                      {" "}VS{" "}
                    </span>
                    <span
                      className={`text-left font-display text-display-sm tracking-wide uppercase ${nameClass("B")}`}
                    >
                      {fight.fighter_b_name}
                      <SideTag show={highlight === "B"} winner={winnerSide !== null} />
                    </span>
                  </h3>

                  {(winnerSide || result) && (
                    <div className="px-4 py-2 border-b border-ufc-border-soft font-mono text-label-sm tracking-[2px] text-center">
                      {winnerSide && (
                        <span className="text-ufc-teal font-bold">
                          WINNER:{" "}
                          {(winnerSide === "A" ? fight.fighter_a_name : fight.fighter_b_name).toUpperCase()}
                        </span>
                      )}
                      {winnerSide && result && <span className="text-ufc-gray-2"> · </span>}
                      {result && <span className="text-ufc-gray-1">{result}</span>}
                    </div>
                  )}

                  {/* Consensus bar: the counts and bar are visual; the sentence names the fighters. */}
                  <div className="px-4 py-2.5 border-b border-ufc-border-soft">
                    <p className="sr-only">
                      Critic consensus: {consensus.aCount} for {fight.fighter_a_name},{" "}
                      {consensus.bCount} for {fight.fighter_b_name}.
                    </p>
                    <div
                      aria-hidden="true"
                      className="grid grid-cols-[auto_1fr_auto] items-center gap-2 font-mono text-label-sm tracking-[2px]"
                    >
                      <span
                        className={
                          consensus.winner === "A"
                            ? "text-ufc-teal font-bold"
                            : "text-ufc-gray-1"
                        }
                      >
                        {consensus.aCount}
                      </span>
                      <div className="h-2 bg-ufc-darker overflow-hidden flex">
                        <div
                          className="h-full bg-ufc-teal transition-all duration-fast ease-mech"
                          style={{ width: `${aPct}%` }}
                        />
                        <div
                          className="h-full bg-ufc-red transition-all duration-fast ease-mech"
                          style={{ width: `${bPct}%` }}
                        />
                      </div>
                      <span
                        className={
                          consensus.winner === "B"
                            ? "text-ufc-teal font-bold"
                            : "text-ufc-gray-1"
                        }
                      >
                        {consensus.bCount}
                      </span>
                    </div>
                  </div>

                  {/* Per-critic picks, only critics who actually picked */}
                  {(() => {
                    const pickers = critics
                      .map((c) => ({ name: c, pick: getCriticPick(fight, c) }))
                      .filter((p) => p.pick !== null);

                    if (pickers.length === 0) {
                      return (
                        <div className="px-4 py-3 font-mono text-label-sm text-ufc-gray-2 tracking-[2px]">
                          NO CRITIC PICKS YET.
                        </div>
                      );
                    }

                    return (
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4">
                        {pickers.map(({ name, pick }) => {
                          const hit = winnerSide ? pick === winnerSide : null;
                          const pickColour =
                            hit === null
                              ? pick === "A"
                                ? "text-ufc-teal"
                                : "text-ufc-red"
                              : hit
                                ? "text-ufc-teal"
                                : "text-ufc-gray-1";
                          return (
                            <div
                              key={name}
                              className="px-3 py-2.5 border-r border-b border-ufc-border-soft"
                              data-pick-result={hit === null ? undefined : hit ? "hit" : "miss"}
                            >
                              <div className="font-mono text-label-sm text-ufc-gray-2 truncate">
                                {name.toUpperCase()}
                              </div>
                              {hit === null ? (
                                <div
                                  className={`font-display text-body-sm tracking-wide uppercase mt-0.5 truncate ${pickColour}`}
                                >
                                  {pick === "A"
                                    ? fight.fighter_a_name
                                    : fight.fighter_b_name}
                                </div>
                              ) : (
                                <div className="flex items-baseline gap-1.5 mt-0.5 min-w-0">
                                  <span
                                    className={`font-mono text-body-sm font-bold shrink-0 ${hit ? "text-ufc-teal" : "text-ufc-red"}`}
                                    aria-hidden="true"
                                  >
                                    {hit ? "✓" : "✗"}
                                  </span>
                                  <span className="sr-only">{hit ? "Correct: " : "Wrong: "}</span>
                                  <span
                                    className={`font-display text-body-sm tracking-wide uppercase truncate min-w-0 ${pickColour}`}
                                  >
                                    {pick === "A"
                                      ? fight.fighter_a_name
                                      : fight.fighter_b_name}
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

export default function CriticsHubPage() {
  return (
    <Suspense
      fallback={
        <div>
          <PageHeader />
          <div className="py-8">
            <Skeleton kind="card" count={3} />
          </div>
        </div>
      }
    >
      <CriticsHub />
    </Suspense>
  );
}
