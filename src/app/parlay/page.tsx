"use client";

import { useEffect, useMemo, useState } from "react";

interface Market {
  id: string;
  category: string;
  label: string;
  confidence: number;
  source: string;
}

interface FightOption {
  fightId: number;
  eventName: string;
  eventDate: string;
  fighterAName: string;
  fighterBName: string;
  weightClass: string;
  markets: Market[];
}

interface Leg {
  legId: string;
  fightId: number;
  matchup: string;
  eventName: string;
  marketId: string;
  category: string;
  label: string;
  confidence: number;
}

const STORAGE_KEY = "ufc-bc-parlay";

export default function ParlayPage() {
  const [options, setOptions] = useState<FightOption[]>([]);
  const [legs, setLegs] = useState<Leg[]>([]);
  const [selectedFightId, setSelectedFightId] = useState<number | null>(null);
  const [selectedMarketId, setSelectedMarketId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  // Load options + persisted legs
  useEffect(() => {
    fetch("/api/parlay/options")
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => setOptions(data))
      .catch(() => setOptions([]));

    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setLegs(JSON.parse(raw));
    } catch {
      // ignore
    }
    setLoaded(true);
  }, []);

  // Persist legs
  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(legs));
    } catch {
      // ignore
    }
  }, [legs, loaded]);

  const selectedFight = useMemo(
    () => options.find((o) => o.fightId === selectedFightId) ?? null,
    [options, selectedFightId]
  );

  const combinedProbability = useMemo(
    () => legs.reduce((acc, leg) => acc * leg.confidence, 1),
    [legs]
  );

  const americanOdds = useMemo(() => {
    if (legs.length === 0 || combinedProbability <= 0) return null;
    const decimal = 1 / combinedProbability;
    if (decimal >= 2) {
      return `+${Math.round((decimal - 1) * 100)}`;
    }
    return `-${Math.round(100 / (decimal - 1))}`;
  }, [legs, combinedProbability]);

  function addLeg() {
    if (!selectedFight || !selectedMarketId) return;
    const market = selectedFight.markets.find((m) => m.id === selectedMarketId);
    if (!market) return;

    const legId = `${selectedFight.fightId}-${market.id}`;
    if (legs.some((l) => l.legId === legId)) return;

    setLegs((prev) => [
      ...prev,
      {
        legId,
        fightId: selectedFight.fightId,
        matchup: `${selectedFight.fighterAName} vs ${selectedFight.fighterBName}`,
        eventName: selectedFight.eventName,
        marketId: market.id,
        category: market.category,
        label: market.label,
        confidence: market.confidence,
      },
    ]);
    setSelectedMarketId(null);
  }

  function removeLeg(legId: string) {
    setLegs((prev) => prev.filter((l) => l.legId !== legId));
  }

  function clearAll() {
    setLegs([]);
  }

  const probPercent = (combinedProbability * 100).toFixed(1);
  const probColor =
    combinedProbability >= 0.5
      ? "text-ufc-teal"
      : combinedProbability >= 0.25
        ? "text-ufc-gold"
        : "text-ufc-red";

  return (
    <div>
      <div className="border-b border-ufc-border pb-3.5 mb-6">
        <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px]">
          [ TOOL ]
        </div>
        <h1 className="font-display text-5xl text-white leading-[0.95] tracking-wide mt-1">
          PARLAY BUILDER
        </h1>
      </div>

      {/* Combined probability hero */}
      <div className="border-2 border-white bg-ufc-dark mb-6 grid grid-cols-[1.4fr_1fr]">
        <div className="p-6 border-r-2 border-ufc-border-soft">
          <div className="font-mono text-[10px] text-ufc-gold tracking-[2px]">
            COMBINED PROBABILITY
          </div>
          <div
            className={`font-display text-[120px] leading-[0.85] tracking-tighter mt-1 ${legs.length === 0 ? "text-ufc-gray-2" : probColor}`}
          >
            {legs.length === 0 ? "—" : probPercent}
            {legs.length > 0 && <span className="text-[56px]">%</span>}
          </div>
          <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px] mt-1">
            {legs.length === 0
              ? "ADD LEGS TO BUILD YOUR PARLAY"
              : `${legs.length} LEG${legs.length === 1 ? "" : "S"} · INDEPENDENT EVENTS`}
          </div>
        </div>
        <div className="bg-ufc-darker p-6 flex flex-col justify-center">
          <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px]">
            IMPLIED ODDS
          </div>
          <div className="font-display text-[64px] text-white leading-[0.9] mt-1 tracking-tighter">
            {americanOdds ?? "—"}
          </div>
          <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px] mt-2">
            FAIR-LINE PRICE · NO VIG
          </div>
        </div>
      </div>

      {/* Add leg form */}
      <div className="border border-ufc-border bg-ufc-dark mb-6 p-5">
        <div className="font-mono text-[10px] text-ufc-gold tracking-[2px] mb-3">
          ADD LEG
        </div>
        <div className="grid grid-cols-[1.5fr_1.5fr_auto] gap-2.5">
          <select
            value={selectedFightId ?? ""}
            onChange={(e) => {
              setSelectedFightId(e.target.value ? Number(e.target.value) : null);
              setSelectedMarketId(null);
            }}
            className="bg-ufc-darker border border-ufc-border text-white font-mono text-[12px] px-3 py-2.5 focus:border-ufc-red focus:outline-none"
          >
            <option value="">SELECT FIGHT...</option>
            {options.map((o) => (
              <option key={o.fightId} value={o.fightId}>
                {o.eventName.toUpperCase()} —{" "}
                {o.fighterAName.toUpperCase()} VS {o.fighterBName.toUpperCase()}
              </option>
            ))}
          </select>
          <select
            value={selectedMarketId ?? ""}
            onChange={(e) => setSelectedMarketId(e.target.value || null)}
            disabled={!selectedFight}
            className="bg-ufc-darker border border-ufc-border text-white font-mono text-[12px] px-3 py-2.5 focus:border-ufc-red focus:outline-none disabled:opacity-50"
          >
            <option value="">
              {selectedFight ? "SELECT MARKET..." : "PICK FIGHT FIRST"}
            </option>
            {selectedFight?.markets.map((m) => (
              <option key={m.id} value={m.id}>
                [{m.category}] {m.label.toUpperCase()} ·{" "}
                {Math.round(m.confidence * 100)}%
              </option>
            ))}
          </select>
          <button
            onClick={addLeg}
            disabled={!selectedFight || !selectedMarketId}
            className="bg-ufc-red text-white px-5 py-2.5 font-mono text-[11px] font-bold tracking-[2px] disabled:opacity-50 hover:bg-red-700 transition-colors"
          >
            ADD →
          </button>
        </div>
        {options.length === 0 && (
          <div className="font-mono text-[10px] text-ufc-gray-2 mt-3">
            NO FIGHTS WITH PREDICTIONS AVAILABLE. RUN REFRESH DATA ON THE EVENTS PAGE.
          </div>
        )}
      </div>

      {/* Legs list */}
      <div className="flex justify-between items-center mb-3">
        <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px]">
          {legs.length} LEG{legs.length === 1 ? "" : "S"} ON SLIP
        </div>
        {legs.length > 0 && (
          <button
            onClick={clearAll}
            className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px] hover:text-ufc-red transition-colors"
          >
            CLEAR ALL ✗
          </button>
        )}
      </div>

      {legs.length === 0 ? (
        <div className="border border-ufc-border bg-ufc-dark p-8 text-center font-mono text-xs text-ufc-gray-2">
          NO LEGS YET.
        </div>
      ) : (
        legs.map((leg, i) => (
          <div
            key={leg.legId}
            className="border border-ufc-border bg-ufc-dark mb-1.5 px-5 py-4 grid grid-cols-[auto_1fr_auto_auto_auto] items-center gap-5"
          >
            <span className="font-mono text-[10px] text-ufc-gray-2">
              {String(i + 1).padStart(2, "0")}
            </span>
            <div>
              <div className="font-display text-xl text-white leading-none tracking-wide">
                {leg.label.toUpperCase()}
              </div>
              <div className="font-mono text-[10px] text-ufc-gray-2 mt-1">
                [{leg.category}] · {leg.matchup.toUpperCase()} ·{" "}
                {leg.eventName.toUpperCase()}
              </div>
            </div>
            <span className="font-mono text-[10px] text-ufc-gray-2">
              {leg.category}
            </span>
            <span className="font-display text-2xl text-ufc-teal leading-none">
              {Math.round(leg.confidence * 100)}%
            </span>
            <button
              onClick={() => removeLeg(leg.legId)}
              className="text-ufc-gray-2 hover:text-ufc-red font-display text-xl transition-colors"
              title="Remove leg"
            >
              ✗
            </button>
          </div>
        ))
      )}
    </div>
  );
}
