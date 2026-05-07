"use client";

import { useEffect, useState } from "react";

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

  useEffect(() => {
    async function loadEvents() {
      try {
        const res = await fetch("/api/events");
        const data = await res.json();
        const list: EventOption[] = Array.isArray(data) ? data : [];
        setEvents(list);
        if (list.length > 0) setSelectedEventId(list[0].id);
        else setLoading(false);
      } catch {
        setLoading(false);
      }
    }
    loadEvents();
  }, []);

  useEffect(() => {
    if (!selectedEventId) return;
    setLoading(true);
    async function loadPredictions() {
      try {
        const res = await fetch(`/api/predictions/${selectedEventId}`);
        const data = await res.json();
        setFights(Array.isArray(data?.fights) ? data.fights : []);
        setPredictions(Array.isArray(data?.predictions) ? data.predictions : []);
        setCritics(Array.isArray(data?.critics) ? data.critics : []);
      } catch {
        setFights([]);
        setPredictions([]);
        setCritics([]);
      } finally {
        setLoading(false);
      }
    }
    loadPredictions();
  }, [selectedEventId]);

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
          <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px]">
            [ CONSENSUS ]
          </div>
          <h1 className="font-display text-5xl text-white leading-[0.95] tracking-wide mt-1">
            CRITICS HUB
          </h1>
        </div>
        <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px] text-right">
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
                onClick={() => setSelectedEventId(ev.id)}
                className={`px-4 py-2 font-mono text-[10px] tracking-[2px] border transition-colors ${
                  active
                    ? "bg-ufc-red border-ufc-red text-white"
                    : "border-ufc-border text-ufc-gray-1 hover:border-white hover:text-white"
                }`}
              >
                <div className="font-bold">{ev.name.toUpperCase()}</div>
                <div className="text-[9px] opacity-80">
                  {formatDate(ev.date)}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {loading ? (
        <p className="text-center text-ufc-gray-2 py-16 font-mono text-xs tracking-[2px]">
          LOADING...
        </p>
      ) : fights.length === 0 ? (
        <p className="text-center text-ufc-gray-2 py-16 font-mono text-xs tracking-[2px]">
          NO FIGHTS ON THIS CARD.
        </p>
      ) : critics.length === 0 ? (
        <div className="border border-ufc-border bg-ufc-dark p-8 text-center">
          <p className="font-display text-2xl text-white tracking-wide mb-2">
            NO CRITIC PREDICTIONS YET
          </p>
          <p className="font-mono text-[11px] text-ufc-gray-2 tracking-[1px]">
            HIT REFRESH DATA ON THE EVENTS PAGE TO PULL THE LATEST PICKS.
          </p>
        </div>
      ) : (
        <>
          {selectedEvent && (
            <div className="section-rule">
              <div className="section-rule-line-gold" />
              <div className="text-center px-2">
                <div className="font-display text-xl text-white tracking-wide uppercase leading-none">
                  {selectedEvent.name}
                </div>
                <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px] mt-1">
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
                      className={`text-right font-display text-lg tracking-wide uppercase ${
                        consensus.winner === "A"
                          ? "text-ufc-teal"
                          : "text-white"
                      }`}
                    >
                      {fight.fighter_a_name}
                    </div>
                    <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px]">
                      VS
                    </div>
                    <div
                      className={`text-left font-display text-lg tracking-wide uppercase ${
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
                    <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2 font-mono text-[10px] tracking-[2px]">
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
                          className="h-full bg-ufc-teal transition-all"
                          style={{ width: `${aPct}%` }}
                        />
                        <div
                          className="h-full bg-ufc-red transition-all"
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

                  {/* Per-critic picks */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4">
                    {critics.map((c, idx) => {
                      const pick = getCriticPick(fight.id, c);
                      return (
                        <div
                          key={c}
                          className={`px-3 py-2.5 border-ufc-border-soft ${
                            idx % 4 !== 3 ? "border-r" : ""
                          } border-b`}
                        >
                          <div className="font-mono text-[9px] text-ufc-gray-2 tracking-[2px] truncate">
                            {c.toUpperCase()}
                          </div>
                          <div
                            className={`font-display text-sm tracking-wide uppercase mt-0.5 truncate ${
                              pick === "A"
                                ? "text-ufc-teal"
                                : pick === "B"
                                  ? "text-ufc-red"
                                  : "text-ufc-gray-2"
                            }`}
                          >
                            {pick === "A"
                              ? fight.fighter_a_name
                              : pick === "B"
                                ? fight.fighter_b_name
                                : "—"}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
