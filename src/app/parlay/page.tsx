"use client";

import { useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";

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

interface FightResult {
  fightId: number;
  fighterAId: number;
  fighterBId: number;
  winnerId: number | null;
  status: "pending" | "final";
}

type LegStatus = "pending" | "won" | "lost" | "graded";

const STORAGE_KEY = "ufc-bc-parlay";
const RESULTS_POLL_MS = 20_000;
// Matches the cap enforced by /api/parlay/results.
const MAX_RESULT_IDS = 100;

function legStatus(leg: Leg, result: FightResult | undefined): LegStatus {
  if (!result || result.status === "pending") return "pending";

  // Moneyline market id: "ml-<fighterId>"
  const mlMatch = leg.marketId.match(/^ml-(\d+)$/);
  if (mlMatch) {
    const pickedFighterId = Number(mlMatch[1]);
    return result.winnerId === pickedFighterId ? "won" : "lost";
  }

  // Non-moneyline (method/rounds/parlay) markets aren't auto-graded yet
  return "graded";
}

const STATUS_TEXT_CLASS: Record<LegStatus, string> = {
  won: "text-green-400",
  lost: "text-ufc-red",
  graded: "text-ufc-gray-1",
  pending: "text-white",
};

const STATUS_PERCENT_CLASS: Record<LegStatus, string> = {
  won: "text-green-400",
  lost: "text-ufc-red",
  graded: "text-ufc-gray-1",
  pending: "text-ufc-teal",
};

const STATUS_BORDER_CLASS: Record<LegStatus, string> = {
  won: "border-green-500/60",
  lost: "border-ufc-red/60",
  graded: "border-ufc-border",
  pending: "border-ufc-border",
};

const STATUS_BADGE: Record<LegStatus, { label: string; cls: string } | null> = {
  won: { label: "WON", cls: "bg-green-500 text-black" },
  lost: { label: "LOST", cls: "bg-ufc-red text-white" },
  graded: { label: "FINAL", cls: "bg-ufc-gray-2 text-black" },
  pending: null,
};

export default function ParlayPage() {
  const [options, setOptions] = useState<FightOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [legs, setLegs] = useState<Leg[]>([]);
  const [results, setResults] = useState<FightResult[]>([]);
  const [selectedFightId, setSelectedFightId] = useState<number | null>(null);
  const [selectedMarketId, setSelectedMarketId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  async function fetchOptions() {
    setLoading(true);
    setError(false);
    try {
      const r = await fetch("/api/parlay/options");
      if (!r.ok) throw new Error("not ok");
      const data = await r.json();
      setOptions(data);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  // Load options + persisted legs
  useEffect(() => {
    // Data fetch on mount. The synchronous setLoading(true)/setError(...) inside
    // matches the initial state here, so it does not cascade a render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchOptions();

    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setLegs(JSON.parse(raw));
    } catch {
      // ignore
    }
    setLoaded(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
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

  // Distinct fight ids on the slip, as a stable key for the results poll.
  const legFightIds = useMemo(
    () =>
      [...new Set(legs.map((l) => l.fightId))]
        .filter((id) => Number.isInteger(id) && id > 0)
        .sort((a, b) => a - b)
        .slice(0, MAX_RESULT_IDS)
        .join(","),
    [legs]
  );

  // Live-poll fight results so legs grade automatically as winners are recorded.
  // Only the slip's own fights are requested, with no date window, so legs
  // graded weeks ago keep their result.
  useEffect(() => {
    if (!legFightIds) return;
    let cancelled = false;

    async function fetchResults() {
      try {
        const r = await fetch(`/api/parlay/results?ids=${legFightIds}`, {
          cache: "no-store",
        });
        if (!r.ok) return;
        const data: FightResult[] = await r.json();
        if (!cancelled) setResults(data);
      } catch {
        // ignore transient errors
      }
    }

    fetchResults();
    const id = setInterval(fetchResults, RESULTS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [legFightIds]);

  const resultsByFight = useMemo(() => {
    const map = new Map<number, FightResult>();
    for (const r of results) map.set(r.fightId, r);
    return map;
  }, [results]);

  const legsWithStatus = useMemo(
    () =>
      legs.map((leg) => ({
        leg,
        status: legStatus(leg, resultsByFight.get(leg.fightId)),
      })),
    [legs, resultsByFight]
  );

  const parlayStatus: LegStatus | "live" = useMemo(() => {
    if (legsWithStatus.length === 0) return "pending";
    if (legsWithStatus.some((l) => l.status === "lost")) return "lost";
    if (legsWithStatus.every((l) => l.status === "won")) return "won";
    if (legsWithStatus.some((l) => l.status === "won" || l.status === "graded"))
      return "live";
    return "pending";
  }, [legsWithStatus]);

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
    parlayStatus === "won"
      ? "text-green-400"
      : parlayStatus === "lost"
        ? "text-ufc-red"
        : combinedProbability >= 0.5
          ? "text-ufc-teal"
          : combinedProbability >= 0.25
            ? "text-ufc-gold"
            : "text-ufc-red";

  const wonCount = legsWithStatus.filter((l) => l.status === "won").length;

  return (
    <div>
      <div className="border-b border-ufc-border pb-3.5 mb-6">
        <div className="text-label-sm font-mono text-ufc-gray-2">
          [ TOOL ]
        </div>
        <h1 className="font-display text-5xl text-white leading-[0.95] tracking-wide mt-1">
          PARLAY BUILDER
        </h1>
      </div>

      {/* Combined probability hero */}
      <div className="border-2 border-white bg-ufc-dark mb-6 grid grid-cols-1 sm:grid-cols-[1.4fr_1fr]">
        <div className="p-6 border-b-2 sm:border-b-0 sm:border-r-2 border-ufc-border-soft">
          <div className="text-label-sm font-mono text-ufc-gold">
            COMBINED PROBABILITY
          </div>
          <div
            className={`font-display text-[120px] leading-[0.85] tracking-tighter mt-1 tabular-nums ${legs.length === 0 ? "text-ufc-gray-2" : probColor}`}
          >
            {legs.length === 0 ? "—" : probPercent}
            {legs.length > 0 && <span className="text-[56px]">%</span>}
          </div>
          <div className="text-label-sm font-mono text-ufc-gray-2 mt-1">
            {legs.length === 0
              ? "ADD LEGS TO BUILD YOUR PARLAY"
              : `${legs.length} LEG${legs.length === 1 ? "" : "S"} · INDEPENDENT EVENTS`}
          </div>
          {legs.length > 0 && parlayStatus !== "pending" && (
            <div className="text-label-sm font-mono mt-2">
              {parlayStatus === "won" && (
                <span className="text-green-400">PARLAY HIT ✓</span>
              )}
              {parlayStatus === "lost" && (
                <span className="text-ufc-red">PARLAY BUSTED ✗</span>
              )}
              {parlayStatus === "live" && (
                <span className="text-ufc-gold">
                  LIVE · {wonCount}/{legs.length} HIT
                </span>
              )}
            </div>
          )}
        </div>
        <div className="bg-ufc-darker p-6 flex flex-col justify-center">
          <div className="text-label-sm font-mono text-ufc-gray-2">
            IMPLIED ODDS
          </div>
          <div className="font-display text-[64px] text-white leading-[0.9] mt-1 tracking-tighter tabular-nums">
            {americanOdds ?? "—"}
          </div>
          <div className="text-label-sm font-mono text-ufc-gray-2 mt-2">
            FAIR-LINE PRICE · NO VIG
          </div>
        </div>
      </div>

      {/* Add leg form */}
      <div className="border border-ufc-border bg-ufc-dark mb-6 p-5">
        <div className="text-label-sm font-mono text-ufc-gold mb-3">
          ADD LEG
        </div>
        {loading ? (
          <Skeleton kind="row" count={2} />
        ) : error ? (
          <ErrorState
            title="Couldn't load parlay options"
            body="The parlay API returned an error."
            retry={fetchOptions}
          />
        ) : options.length === 0 ? (
          <EmptyState
            label="NO BETS AVAILABLE"
            title="The book hasn't opened"
            body="Run the analysis pipeline to populate parlay options."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-[1.5fr_1.5fr_auto] gap-2.5">
            <select
              value={selectedFightId ?? ""}
              onChange={(e) => {
                setSelectedFightId(e.target.value ? Number(e.target.value) : null);
                setSelectedMarketId(null);
              }}
              className="min-w-0 bg-ufc-darker border border-ufc-border text-white font-mono text-body-sm px-3 py-2.5 focus:border-ufc-red"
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
              className="min-w-0 bg-ufc-darker border border-ufc-border text-white font-mono text-body-sm px-3 py-2.5 focus:border-ufc-red disabled:opacity-50"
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
              className="bg-ufc-red text-white px-5 py-2.5 font-mono text-label-md font-bold disabled:opacity-50 hover:bg-red-700 transition-colors"
            >
              ADD →
            </button>
          </div>
        )}
      </div>

      {/* Legs list */}
      <div className="flex justify-between items-center mb-3">
        <div className="text-label-sm font-mono text-ufc-gray-2">
          {legs.length} LEG{legs.length === 1 ? "" : "S"} ON SLIP
        </div>
        {legs.length > 0 && (
          <button
            onClick={clearAll}
            className="text-label-sm font-mono text-ufc-gray-2 hover:text-ufc-red transition-colors"
          >
            CLEAR ALL ✗
          </button>
        )}
      </div>

      {legs.length === 0 ? (
        <div className="border border-ufc-border bg-ufc-dark p-8 text-center text-body-sm font-mono text-ufc-gray-2">
          NO LEGS YET.
        </div>
      ) : (
        legsWithStatus.map(({ leg, status }, i) => {
          const badge = STATUS_BADGE[status];
          return (
            <div
              key={leg.legId}
              className={`border bg-ufc-dark mb-1.5 px-4 sm:px-5 py-4 grid grid-cols-[auto_1fr_auto_auto_auto_auto] items-center gap-3 sm:gap-5 transition-colors ${STATUS_BORDER_CLASS[status]}`}
            >
              <span className="text-label-sm font-mono text-ufc-gray-2">
                {String(i + 1).padStart(2, "0")}
              </span>
              <div>
                <div
                  className={`font-display text-display-sm leading-none tracking-wide transition-colors ${STATUS_TEXT_CLASS[status]}`}
                >
                  {leg.label.toUpperCase()}
                </div>
                <div className="text-label-sm font-mono text-ufc-gray-2 mt-1">
                  [{leg.category}] · {leg.matchup.toUpperCase()} ·{" "}
                  {leg.eventName.toUpperCase()}
                </div>
              </div>
              <span className="hidden sm:inline text-label-sm font-mono text-ufc-gray-2">
                {leg.category}
              </span>
              {badge ? (
                <span
                  className={`text-label-sm font-mono font-bold px-2 py-[3px] ${badge.cls}`}
                >
                  {badge.label}
                </span>
              ) : (
                <span className="text-label-sm font-mono text-ufc-gray-2">
                  PENDING
                </span>
              )}
              <span
                className={`font-display text-2xl leading-none transition-colors tabular-nums ${STATUS_PERCENT_CLASS[status]}`}
              >
                {Math.round(leg.confidence * 100)}%
              </span>
              <button
                onClick={() => removeLeg(leg.legId)}
                className="text-ufc-gray-2 hover:text-ufc-red font-display text-display-sm transition-colors"
                title="Remove leg"
              >
                ✗
              </button>
            </div>
          );
        })
      )}
    </div>
  );
}
