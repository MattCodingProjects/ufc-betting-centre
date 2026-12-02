"use client";

import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";

interface FightSummary {
  id: number;
  fighter_a_name: string;
  fighter_b_name: string;
  fighter_a_id: number;
  fighter_b_id: number;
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
}

function formatDate(d: string) {
  return new Date(d)
    .toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    })
    .toUpperCase();
}

export default function CriticsHubPage() {
  const [events, setEvents] = useState<EventOption[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);
  const [fights, setFights] = useState<FightSummary[]>([]);
  const [predictions, setPredictions] = useState<PredictionData[]>([]);
  const [critics, setCritics] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Bumping an attempt counter re-runs the matching effect (used by retry).
  const [eventsAttempt, setEventsAttempt] = useState(0);
  const [predictionsAttempt, setPredictionsAttempt] = useState(0);

  useEffect(() => {
    async function loadEvents() {
      try {
        const res = await fetch("/api/events");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const list: EventOption[] = Array.isArray(data) ? data : [];
        setEvents(list);
        if (list.length > 0) setSelectedEventId(list[0].id);
        else setLoading(false);
      } catch {
        setError("events");
        setLoading(false);
      }
    }
    loadEvents();
  }, [eventsAttempt]);

  useEffect(() => {
    if (!selectedEventId) return;
    async function loadPredictions() {
      try {
        const res = await fetch(`/api/predictions/${selectedEventId}`);
        if (!res.ok) throw new Error("predictions fetch failed");
        const data = await res.json();
        setFights(Array.isArray(data?.fights) ? data.fights : []);
        setPredictions(Array.isArray(data?.predictions) ? data.predictions : []);
        setCritics(Array.isArray(data?.critics) ? data.critics : []);
      } catch {
        setError("predictions");
        setFights([]);
        setPredictions([]);
        setCritics([]);
      } finally {
        setLoading(false);
      }
    }
    loadPredictions();
  }, [selectedEventId, predictionsAttempt]);

  function selectEvent(id: number) {
    if (id === selectedEventId) return;
    setLoading(true);
    setError(null);
    setSelectedEventId(id);
  }

  // Retry whichever request failed: the event list, or the selected card's predictions.
  function refetch() {
    setLoading(true);
    setError(null);
    if (selectedEventId) setPredictionsAttempt((n) => n + 1);
    else setEventsAttempt((n) => n + 1);
  }

  function getCriticPick(
    fightId: number,
    criticName: string
  ): "A" | "B" | null {
    const pred = predictions.find(
      (p) => p.fight_id === fightId && p.source_name === criticName
    );
    if (!pred) return null;
    const fight = fights.find((f) => f.id === fightId);
    if (!fight) return null;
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

  const selectedEvent = events.find((e) => e.id === selectedEventId);

  return (
    <div>
      <div className="flex justify-between items-end border-b border-ufc-border pb-3.5 mb-6">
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

      {events.length > 0 && (
        <div className="mb-8 flex flex-wrap gap-2">
          {events.map((ev) => {
            const active = ev.id === selectedEventId;
            return (
              <button
                key={ev.id}
                onClick={() => selectEvent(ev.id)}
                className={`px-4 py-2 font-mono text-label-sm tracking-[2px] border transition-colors duration-fast ease-mech ${
                  active
                    ? "bg-ufc-red border-ufc-red text-white"
                    : "border-ufc-border text-ufc-gray-1 hover:border-white hover:text-white"
                }`}
              >
                <div className="font-bold">{ev.name.toUpperCase()}</div>
                <div className="text-label-sm opacity-80">
                  {formatDate(ev.date)}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {loading ? (
        <div className="py-8">
          <Skeleton kind="card" count={3} />
        </div>
      ) : error === "events" ? (
        <ErrorState
          title="Couldn't load critics"
          body="The events API returned an error."
          retry={refetch}
        />
      ) : error === "predictions" ? (
        <ErrorState
          title="Couldn't load critics"
          body="The predictions API returned an error."
          retry={refetch}
        />
      ) : events.length === 0 ? (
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
                <div className="font-display text-display-sm text-white tracking-wide uppercase leading-none">
                  {selectedEvent.name}
                </div>
                <div className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px] mt-1">
                  {critics.length} CRITIC{critics.length === 1 ? "" : "S"} ·{" "}
                  {fights.length} FIGHT{fights.length === 1 ? "" : "S"}
                </div>
              </div>
              <div className="section-rule-line-gold" />
            </div>
          )}

          <div className="space-y-5">
            {fights.map((fight) => {
              const consensus = getConsensus(fight);
              const total = consensus.aCount + consensus.bCount;
              const aPct = total ? (consensus.aCount / total) * 100 : 50;
              const bPct = total ? (consensus.bCount / total) * 100 : 50;

              return (
                <div
                  key={fight.id}
                  className="border border-ufc-border bg-ufc-dark"
                >
                  {/* Matchup header */}
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-3 border-b border-ufc-border-soft">
                    <div
                      className={`text-right font-display text-display-sm tracking-wide uppercase ${
                        consensus.winner === "A"
                          ? "text-ufc-teal"
                          : "text-white"
                      }`}
                    >
                      {fight.fighter_a_name}
                    </div>
                    <div className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px]">
                      VS
                    </div>
                    <div
                      className={`text-left font-display text-display-sm tracking-wide uppercase ${
                        consensus.winner === "B"
                          ? "text-ufc-teal"
                          : "text-white"
                      }`}
                    >
                      {fight.fighter_b_name}
                    </div>
                  </div>

                  {/* Consensus bar */}
                  <div className="px-4 py-2.5 border-b border-ufc-border-soft">
                    <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2 font-mono text-label-sm tracking-[2px]">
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

                  {/* Per-critic picks — only critics who actually picked */}
                  {(() => {
                    const pickers = critics
                      .map((c) => ({ name: c, pick: getCriticPick(fight.id, c) }))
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
                        {pickers.map(({ name, pick }) => (
                          <div
                            key={name}
                            className="px-3 py-2.5 border-r border-b border-ufc-border-soft"
                          >
                            <div className="font-mono text-label-sm text-ufc-gray-2 truncate">
                              {name.toUpperCase()}
                            </div>
                            <div
                              className={`font-display text-body-sm tracking-wide uppercase mt-0.5 truncate ${
                                pick === "A" ? "text-ufc-teal" : "text-ufc-red"
                              }`}
                            >
                              {pick === "A"
                                ? fight.fighter_a_name
                                : fight.fighter_b_name}
                            </div>
                          </div>
                        ))}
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
