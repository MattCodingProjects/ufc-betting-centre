"use client";

import { useEffect, useRef, useState } from "react";
import LogBetDialog, { LOG_BET_BUTTON } from "@/components/LogBetDialog";
import OddsInput from "@/components/OddsInput";
import { edgeTone, formatEdge, saveOdds, sourceLabel, StakeValue } from "@/components/ValuePanel";
import { useBankroll } from "@/lib/useBankroll";
import {
  assess,
  formatAge,
  formatOdds,
  formatSignedMoney,
  normalizeSelection,
  type OddsMarket,
  type OddsResponse,
} from "@/lib/odds";

interface Bet {
  id: number;
  bet_type: string;
  pick: string;
  reasoning: string;
  confidence: number;
}

interface Props {
  bets: Bet[];
  fightId: number;
  /** Odds for the fight, or null while loading or after an error (prices hidden). */
  odds: OddsResponse | null;
  onOddsChanged: () => void;
  now: number;
  settled: boolean;
}

const BET_TYPE_LABELS: Record<string, string> = {
  moneyline: "MONEYLINE",
  method: "METHOD",
  rounds: "ROUNDS",
  parlay: "PARLAY",
};

const BET_MARKETS: Record<string, OddsMarket> = {
  moneyline: "moneyline",
  method: "method",
  rounds: "rounds",
  parlay: "other",
};

export default function RecommendedBet({ bets, fightId, odds, onOddsChanged, now, settled }: Props) {
  if (bets.length === 0) {
    return (
      <p className="font-mono text-label-md text-ufc-gray-2">
        NO BET RECOMMENDATIONS YET.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      {bets.map((bet, i) => (
        <BetCard
          key={bet.id}
          bet={bet}
          primary={i === 0}
          fightId={fightId}
          odds={odds}
          onOddsChanged={onOddsChanged}
          now={now}
          settled={settled}
        />
      ))}
    </div>
  );
}

function BetCard({
  bet,
  primary,
  fightId,
  odds,
  onOddsChanged,
  now,
  settled,
}: {
  bet: Bet;
  primary: boolean;
  fightId: number;
  odds: OddsResponse | null;
  onOddsChanged: () => void;
  now: number;
  settled: boolean;
}) {
  const { settings } = useBankroll();
  const [entering, setEntering] = useState(false);
  const [logging, setLogging] = useState(false);
  const priceTriggerRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const selection = normalizeSelection(bet.pick);
  const line = odds?.bets[selection] ?? null;
  const current = line?.current ?? null;
  const a = assess(bet.confidence, current?.odds ?? null, settings);

  // The ADD / UPDATE PRICE button is replaced by the entry form; once the form
  // closes (CANCEL, Escape or a save), focus goes back to the button.
  useEffect(() => {
    if (entering || !returnFocus.current) return;
    returnFocus.current = false;
    priceTriggerRef.current?.focus();
  }, [entering]);

  function stopEntering() {
    returnFocus.current = true;
    setEntering(false);
  }

  return (
    <div
      className={
        primary
          ? "border border-ufc-gold p-4 bg-[#0f0d05] min-w-0 flex flex-col"
          : "border border-ufc-border p-4 min-w-0 flex flex-col"
      }
    >
      <div className={`font-mono text-label-sm ${primary ? "text-ufc-gold" : "text-ufc-gray-2"}`}>
        {primary ? "PRIMARY · " : ""}
        {BET_TYPE_LABELS[bet.bet_type] || bet.bet_type.toUpperCase()}
      </div>
      <div className="font-display text-display-sm text-white mt-1 leading-none break-words">
        {bet.pick.toUpperCase()}
      </div>
      <p className="font-body text-body-sm text-ufc-gray-1 mt-2 leading-relaxed">{bet.reasoning}</p>
      <div className="font-mono text-display-sm text-ufc-teal font-extrabold mt-3">
        {Math.round(bet.confidence * 100)}%
      </div>

      {odds && (
        <div className="mt-auto pt-3">
          <div className="border-t border-ufc-border-soft pt-3">
            {current && a ? (
              <>
                <dl className="grid grid-cols-3 gap-x-3 gap-y-2 font-mono">
                  <div className="min-w-0">
                    <dt className="text-label-sm text-ufc-gray-2">PRICE</dt>
                    <dd className="text-mono-data tabular-nums text-white mt-1">
                      {formatOdds(current.odds, settings.oddsFormat)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-label-sm text-ufc-gray-2">EDGE</dt>
                    <dd className={`text-mono-data tabular-nums font-bold mt-1 ${edgeTone(a.edge)}`}>
                      {a.edge !== null ? formatEdge(a.edge) : "N/A"}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-label-sm text-ufc-gray-2">STAKE</dt>
                    <dd className="text-mono-data tabular-nums mt-1">
                      <StakeValue a={a} settled={settled} />
                    </dd>
                  </div>
                </dl>
                <p className="font-mono text-label-sm text-ufc-gray-2 mt-2 break-words">
                  {sourceLabel(current)} · {formatAge(current.capturedAt, now)} · VIG NOT REMOVED
                  {a.ev !== null ? ` · EV ${formatSignedMoney(a.ev * 100)} PER $100` : ""}
                </p>
              </>
            ) : (
              <p className="font-mono text-label-sm text-ufc-gray-2">NO PRICE FOR THIS BET.</p>
            )}

            {!settled &&
              (entering ? (
                <div
                  className="mt-3"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      stopEntering();
                    }
                  }}
                >
                  <OddsInput
                    label={current ? "UPDATE PRICE" : "ADD PRICE"}
                    subject={bet.pick}
                    autoFocus
                    onSubmit={async (decimal) => {
                      const err = await saveOdds({
                        fightId,
                        market: BET_MARKETS[bet.bet_type] ?? "other",
                        selection: bet.pick,
                        label: bet.pick,
                        odds: decimal,
                      });
                      if (!err) {
                        stopEntering();
                        onOddsChanged();
                      }
                      return err;
                    }}
                  />
                  <button
                    type="button"
                    onClick={stopEntering}
                    className="font-mono text-label-sm text-ufc-gray-1 underline underline-offset-2 hover:text-white"
                  >
                    CANCEL
                  </button>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    ref={priceTriggerRef}
                    type="button"
                    onClick={() => setEntering(true)}
                    className="border border-ufc-border text-ufc-gray-1 font-mono text-label-sm px-3 py-2 transition-colors duration-fast ease-mech hover:text-white hover:border-white"
                  >
                    {current ? "UPDATE PRICE" : "ADD PRICE"}
                    <span className="sr-only"> for {bet.pick}</span>
                  </button>
                  <button type="button" onClick={() => setLogging(true)} className={LOG_BET_BUTTON}>
                    LOG BET
                    <span className="sr-only"> on {bet.pick}</span>
                  </button>
                </div>
              ))}
            {logging && (
              <LogBetDialog
                legs={[
                  {
                    fightId,
                    selection: bet.pick,
                    market: BET_MARKETS[bet.bet_type] ?? "other",
                    label: bet.pick,
                    odds: current?.odds ?? null,
                  },
                ]}
                defaultStake={a && !a.noBet ? a.stake : null}
                modelProbability={bet.confidence}
                onClose={() => setLogging(false)}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
