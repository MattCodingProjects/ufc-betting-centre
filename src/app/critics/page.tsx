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

export default function CriticsHubPage() {
  const [events, setEvents] = useState<any[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);
  const [fights, setFights] = useState<FightSummary[]>([]);
  const [predictions, setPredictions] = useState<PredictionData[]>([]);
  const [critics, setCritics] = useState<string[]>([]);

  useEffect(() => {
    async function loadEvents() {
      const res = await fetch("/api/events");
      const data = await res.json();
      setEvents(data);
      if (data.length > 0) {
        setSelectedEventId(data[0].id);
      }
    }
    loadEvents();
  }, []);

  useEffect(() => {
    if (!selectedEventId) return;
    async function loadPredictions() {
      const res = await fetch(`/api/predictions/${selectedEventId}`);
      const data = await res.json();
      setFights(data.fights);
      setPredictions(data.predictions);
      setCritics(data.critics);
    }
    loadPredictions();
  }, [selectedEventId]);

  function getCriticPick(fightId: number, criticName: string): string | null {
    const pred = predictions.find(
      (p) => p.fight_id === fightId && p.source_name === criticName
    );
    if (!pred) return null;
    const fight = fights.find((f) => f.id === fightId);
    if (!fight) return null;
    return pred.picked_fighter_id === fight.fighter_a_id
      ? fight.fighter_a_name
      : fight.fighter_b_name;
  }

  function getConsensus(fightId: number): string {
    const fightPreds = predictions.filter((p) => p.fight_id === fightId);
    if (fightPreds.length === 0) return "—";
    const fight = fights.find((f) => f.id === fightId);
    if (!fight) return "—";
    const forA = fightPreds.filter((p) => p.picked_fighter_id === fight.fighter_a_id).length;
    const forB = fightPreds.length - forA;
    if (forA > forB) return `${fight.fighter_a_name} (${forA}-${forB})`;
    if (forB > forA) return `${fight.fighter_b_name} (${forB}-${forA})`;
    return "Split";
  }

  return (
    <div>
      <h1 className="label-text text-ufc-gold text-base mb-4">Critics Hub</h1>

      {events.length > 0 && (
        <div className="mb-6">
          <select
            value={selectedEventId ?? ""}
            onChange={(e) => setSelectedEventId(Number(e.target.value))}
            className="bg-ufc-dark border border-ufc-border text-white px-4 py-2 rounded text-sm"
          >
            {events.map((ev: any) => (
              <option key={ev.id} value={ev.id}>
                {ev.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {fights.length > 0 && critics.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-ufc-border">
                <th className="text-left text-gray-500 py-2 px-3">Fight</th>
                {critics.map((c) => (
                  <th key={c} className="text-center text-gray-500 py-2 px-3">
                    {c}
                  </th>
                ))}
                <th className="text-center text-ufc-gold py-2 px-3">Consensus</th>
              </tr>
            </thead>
            <tbody>
              {fights.map((fight) => (
                <tr key={fight.id} className="border-b border-ufc-border/50">
                  <td className="text-white py-2 px-3 font-bold">
                    {fight.fighter_a_name} vs {fight.fighter_b_name}
                  </td>
                  {critics.map((c) => {
                    const pick = getCriticPick(fight.id, c);
                    const isA = pick === fight.fighter_a_name;
                    return (
                      <td
                        key={c}
                        className={`text-center py-2 px-3 font-bold ${
                          pick
                            ? isA
                              ? "text-ufc-teal"
                              : "text-ufc-red"
                            : "text-gray-600"
                        }`}
                      >
                        {pick ?? "—"}
                      </td>
                    );
                  })}
                  <td className="text-center text-ufc-gold py-2 px-3 font-bold">
                    {getConsensus(fight.id)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-gray-500 text-center py-16">
          No predictions available yet. Refresh data from the Events page first.
        </p>
      )}
    </div>
  );
}
