"use client";

import { useEffect, useRef, useState } from "react";
import LogBetDialog, { LOG_BET_BUTTON } from "@/components/LogBetDialog";
import OddsInput from "@/components/OddsInput";
import { AddToParlay, edgeTone, formatEdge, saveOdds, sourceLabel, StakeValue } from "@/components/ValuePanel";
import { useBankroll } from "@/lib/useBankroll";
import { parsePick } from "@/lib/parlay";
import {
  assess,
  devig2,
  devigBlocker,
  formatAge,
  formatOdds,
  formatPct,
  formatSignedMoney,
  normalizeSelection,
  type Assessment,
  type OddsLine,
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

/** The AI's win probability for one fighter: the value panel's MODEL. */
export interface SideProbability {
  id: number;
  modelProb: number | null;
}

interface Props {
  bets: Bet[];
  fightId: number;
  /**
   * The AI's win probability per fighter, the same values the value panel
   * gets. An "X to win" card prices X with it; without one for X it falls
   * back to Claude's bet confidence.
   */
  sides?: readonly SideProbability[];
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

/**
 * How a recommended bet is priced on its card.
 *
 * A plain moneyline pick ("X to win") is X's moneyline: it is priced from
 * X's `ml:` line with the AI's win probability for X and weighed against
 * the other side exactly as the value panel does (de-vigged when assess()
 * allows it), so the card and the value panel show the same model, fair
 * probability, edge and stake. Only when the AI has no probability for X
 * does the card use Claude's bet confidence (labelled CLAUDE BET
 * CONFIDENCE), and only when X's moneyline has no price does it fall back to
 * the bet's own line (vig not removed). Every other pick is weighed with
 * Claude's bet confidence against its own price's implied probability (EDGE
 * VS IMPLIED).
 */
export interface BetPricing {
  /** The line the card shows and logs, or null when it has no price. */
  line: OddsLine | null;
  /** Odds selection key the card logs and saves to. */
  selection: string;
  market: OddsMarket;
  /** Fighter whose moneyline this is, for a moneyline pick. */
  fighterId: number | null;
  a: Assessment | null;
  /** True when the edge is against the moneyline market (de-vigged when allowed), false when against the implied price. */
  moneyline: boolean;
  /** De-vigged fair probability and the other side's price, only when the market may be de-vigged. */
  fair: number | null;
  opposingOdds: number | null;
  /** Probability the card is priced with (and LOG BET stores). */
  model: number;
  /** "ai": the AI's win probability for X (the value panel's MODEL); "bet": Claude's bet confidence. */
  modelSource: "ai" | "bet";
}

function validProb(p: number | null | undefined): p is number {
  return typeof p === "number" && Number.isFinite(p) && p > 0 && p < 1;
}

export function priceBet(
  bet: Pick<Bet, "bet_type" | "pick" | "confidence">,
  odds: OddsResponse,
  sizing: Parameters<typeof assess>[2],
  sideProbs: readonly SideProbability[] = []
): BetPricing {
  const ownSelection = normalizeSelection(bet.pick);
  const own = odds.bets[ownSelection] ?? null;
  const market = BET_MARKETS[bet.bet_type] ?? "other";
  const sides = Object.values(odds.moneyline).filter((l) => l.fighterId !== null);
  const pick =
    sides.length === 2
      ? parsePick(
          { label: bet.pick },
          {
            fighterAId: sides[0].fighterId as number,
            fighterAName: sides[0].label,
            fighterBId: sides[1].fighterId as number,
            fighterBName: sides[1].label,
          }
        )
      : null;
  if (pick?.kind === "moneyline") {
    const ai = sideProbs.find((sp) => sp.id === pick.fighterId)?.modelProb ?? null;
    const model = validProb(ai) ? ai : bet.confidence;
    const modelSource = validProb(ai) ? "ai" : "bet";
    const ml = odds.moneyline[String(pick.fighterId)] ?? null;
    const other = sides.find((l) => l.fighterId !== pick.fighterId) ?? null;
    if (ml?.current || !own?.current) {
      const cur = ml?.current ?? null;
      const opp = other?.current ?? null;
      const deviggable = cur !== null && opp !== null && devigBlocker(cur, opp) === null;
      return {
        fair: deviggable ? devig2(cur.odds, opp.odds) : null,
        opposingOdds: deviggable ? opp.odds : null,
        line: ml,
        selection: `ml:${pick.fighterId}`,
        market: "moneyline",
        fighterId: pick.fighterId,
        a: assess(model, ml?.current ?? null, sizing, other?.current ?? null),
        moneyline: true,
        model,
        modelSource,
      };
    }
    return {
      fair: null,
      opposingOdds: null,
      line: own,
      selection: ownSelection,
      market: "moneyline",
      fighterId: pick.fighterId,
      a: assess(model, own.current, sizing, null),
      moneyline: true,
      model,
      modelSource,
    };
  }
  return {
    fair: null,
    opposingOdds: null,
    line: own,
    selection: ownSelection,
    market,
    fighterId: null,
    a: assess(bet.confidence, own?.current ?? null, sizing),
    moneyline: false,
    model: bet.confidence,
    modelSource: "bet",
  };
}

export default function RecommendedBet({ bets, fightId, sides = [], odds, onOddsChanged, now, settled }: Props) {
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
          sides={sides}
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
  sides,
  odds,
  onOddsChanged,
  now,
  settled,
}: {
  bet: Bet;
  primary: boolean;
  fightId: number;
  sides: readonly SideProbability[];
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
  const pricing = odds ? priceBet(bet, odds, settings, sides) : null;
  const current = pricing?.line?.current ?? null;
  const a = pricing?.a ?? null;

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
                    <dt className="text-label-sm text-ufc-gray-2 break-words">
                      {pricing?.moneyline ? "EDGE" : "EDGE VS IMPLIED"}
                    </dt>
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
                <p className="font-mono text-label-sm text-ufc-gray-2 mt-2 break-words" data-testid={`rec-model-${bet.id}`}>
                  MODEL {formatPct(pricing!.model)} ·{" "}
                  {pricing!.modelSource === "ai" ? "AI WIN PROBABILITY" : "CLAUDE BET CONFIDENCE"}
                </p>
                <p className="font-mono text-label-sm text-ufc-gray-2 mt-1 break-words">
                  {sourceLabel(current)} · {formatAge(current.capturedAt, now)}
                  {pricing?.moneyline ? " · MONEYLINE" : ""} · {a.devigged ? "VIG REMOVED" : "VIG NOT REMOVED"}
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
                      // A moneyline pick's price is X's moneyline price (the value panel's line).
                      const err = await saveOdds(
                        pricing?.fighterId != null
                          ? { fightId, market: "moneyline", fighterId: pricing.fighterId, odds: decimal }
                          : {
                              fightId,
                              market: BET_MARKETS[bet.bet_type] ?? "other",
                              selection: bet.pick,
                              label: bet.pick,
                              odds: decimal,
                            }
                      );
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
                  <AddToParlay
                    pick={{ fightId, marketId: `rec-${bet.id}`, label: bet.pick }}
                    subject={bet.pick}
                    className="basis-full"
                  />
                </div>
              ))}
            {logging && (
              <LogBetDialog
                legs={[
                  {
                    fightId,
                    selection: pricing?.selection.startsWith("ml:") ? pricing.selection : bet.pick,
                    market: pricing?.market ?? BET_MARKETS[bet.bet_type] ?? "other",
                    label: bet.pick,
                    odds: current?.odds ?? null,
                  },
                ]}
                defaultStake={a && !a.noBet ? a.stake : null}
                modelProbability={pricing?.model ?? bet.confidence}
                fairProbability={pricing?.fair ?? null}
                opposingOdds={pricing?.opposingOdds ?? null}
                onClose={() => setLogging(false)}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
