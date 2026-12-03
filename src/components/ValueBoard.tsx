"use client";

import Link from "next/link";
import { AddToParlay, edgeTone, formatEdge } from "@/components/ValuePanel";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { useBankroll, type BankrollPrefs } from "@/lib/useBankroll";
import { assess, formatMoney, formatOdds, formatPct, formatSignedMoney, type Assessment } from "@/lib/odds";
import type { SlipMarketRef } from "@/lib/slipStore";
import type { ValueResponse, ValueSpot } from "@/app/api/value/route";

export type ValueBoardState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; data: ValueResponse };

interface Props {
  state: ValueBoardState;
  onRetry: () => void;
  /** Rows the board shows when full (the /api/value limit); the loading state reserves their height. */
  rows: number;
}

export const BET_TYPE_LABELS: Record<string, string> = {
  moneyline: "REC BET · MONEYLINE",
  method: "REC BET · METHOD",
  rounds: "REC BET · ROUNDS",
  parlay: "REC BET · PARLAY",
};

/*
 * From lg up every row has the same height at default text spacing (the
 * label and sub-line truncate), so the loading block reserves exactly the
 * height of a full board: ROW_H per row plus the list gap. Below lg the label
 * and sub-line wrap rather than truncate, so ROW_H there is a minimum: a row
 * is at least two lines of names, a 3 x 2 metric grid and the ADD TO PARLAY
 * button. Rows use a minimum
 * height, not a fixed one, so wrapping or user text spacing can grow them
 * instead of clipping the text.
 */
const ROW_CLASS = "min-h-[186px] lg:min-h-[64px]";
const LIST_GAP = "flex flex-col gap-2";

function reservedHeight(rows: number): { base: string; lg: string } {
  return { base: `${rows * 186 + (rows - 1) * 8}px`, lg: `${rows * 64 + (rows - 1) * 8}px` };
}

export default function ValueBoard({ state, onRetry, rows }: Props) {
  const { settings } = useBankroll();
  const reserve = reservedHeight(rows);

  return (
    <section aria-labelledby="value-board-title" aria-busy={state.kind === "loading"} className="mb-6">
      <div className="section-rule mt-6 flex-wrap gap-y-1">
        <h2 id="value-board-title" className="font-display text-display-sm text-white font-normal">
          TOP VALUE
        </h2>
        <span className="section-rule-line-gold min-w-[24px]" />
        <span className="font-mono text-label-sm text-ufc-gray-2 flex flex-wrap items-center gap-x-2">
          <span>MODEL vs MARKET · BEST EV FIRST</span>
          <span aria-hidden="true">·</span>
          <Link
            href="/value"
            className="text-ufc-gold underline underline-offset-2 transition-colors duration-fast ease-mech hover:text-white"
          >
            {state.kind === "ready" ? `SEE ALL ${state.data.total} SPOTS` : "SEE ALL SPOTS"}
          </Link>
        </span>
      </div>

      {state.kind === "loading" && (
        <div
          data-testid="value-board-loading"
          className="overflow-hidden h-[var(--vb-h)] lg:h-[var(--vb-h-lg)]"
          style={{ "--vb-h": reserve.base, "--vb-h-lg": reserve.lg } as React.CSSProperties}
        >
          <Skeleton kind="card" count={rows + 1} />
        </div>
      )}

      {state.kind === "error" && (
        <ErrorState title="Couldn't load value" body="The value API returned an error." retry={onRetry} />
      )}

      {state.kind === "ready" &&
        (state.data.spots.length === 0 ? (
          <EmptyState
            label="NO VALUE"
            title="No priced value right now"
            body="No upcoming moneyline or recommended bet has a price the model beats. Add prices on a fight page."
          />
        ) : (
          <ol className={LIST_GAP} data-testid="value-board">
            {state.data.spots.map((spot, i) => (
              <ValueRow
                key={`${spot.fightId}|${spot.selection}`}
                spot={spot}
                rank={i + 1}
                settings={settings}
              />
            ))}
          </ol>
        ))}

      <p className="font-mono text-label-sm text-ufc-gold mt-3">
        MODEL PROBABILITIES ARE UNCALIBRATED.{" "}
        <Link href="/accuracy" className="underline underline-offset-2 hover:text-white">
          SEE ACCURACY
        </Link>
        . STAKES USE YOUR BANKROLL SETTINGS. NOT FINANCIAL ADVICE.
      </p>
    </section>
  );
}

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="font-mono text-label-sm text-ufc-gray-2">{label}</dt>
      <dd className="font-mono text-mono-data tabular-nums text-white mt-0.5 whitespace-nowrap">{children}</dd>
    </div>
  );
}

/**
 * Stake cell: the value panel's NO BET rules (assess() in src/lib/odds.ts),
 * shown on one line so every row keeps its height; the reason is in the
 * accessible name and the tooltip.
 */
function StakeCell({ a }: { a: Assessment | null }) {
  if (!a) return <span className="text-ufc-gray-2">NO PRICE</span>;
  if (a.noBet) {
    return (
      <span className="text-ufc-red font-bold" title={a.noBet}>
        NO BET<span className="sr-only">: {a.noBet.toLowerCase()}</span>
      </span>
    );
  }
  return <span className="text-ufc-teal font-bold">{formatMoney(a.stake)}</span>;
}

/** The price of a spot with its source, book and time, for assess(). */
export function assessSpot(spot: ValueSpot, settings: BankrollPrefs): Assessment | null {
  const quote = { odds: spot.price, source: spot.source, book: spot.book, capturedAt: spot.capturedAt };
  // A moneyline price is weighed against the other side (de-vigged when allowed); a prop has none.
  return assess(spot.modelProb, quote, settings, spot.selection.startsWith("ml:") ? spot.opposing : undefined);
}

/** The parlay leg a spot stands for (see findMarket in src/lib/slipStore.ts). */
export function spotPick(spot: ValueSpot): SlipMarketRef {
  return spot.kind === "moneyline" && spot.fighterId !== null
    ? { fightId: spot.fightId, marketId: `ml-${spot.fighterId}`, label: `${spot.label} to win` }
    : { fightId: spot.fightId, label: spot.label };
}

/** What a spot is, for its sub-line: "MONEYLINE", "REC BET · ROUNDS". */
export function spotTag(spot: ValueSpot): string {
  return spot.kind === "moneyline" ? "MONEYLINE" : (BET_TYPE_LABELS[spot.betType] ?? "REC BET");
}

/** One value spot as a ranked row (the TOP VALUE board and /value). */
export function ValueRow({ spot, rank, settings }: { spot: ValueSpot; rank: number; settings: BankrollPrefs }) {
  // Same assessment as the fight page: the board stake follows the value panel's NO BET rules.
  const a = assessSpot(spot, settings);
  const matchup = `${spot.fighterAName} vs ${spot.fighterBName}`.toUpperCase();
  const sub = `${spotTag(spot)} · ${matchup} · ${spot.eventName.toUpperCase()}`;
  const pick = spot.kind === "moneyline" ? `${spot.label} to win` : spot.label;

  // The link covers the row (its ::after spans the item); ADD TO PARLAY sits
  // above it, so no control is nested in the link.
  return (
    <li
      className={`${ROW_CLASS} relative border border-ufc-border bg-ufc-dark px-4 py-3 transition-colors duration-fast ease-mech hover:border-ufc-red focus-within:border-ufc-red`}
    >
      <div className="grid grid-cols-[1.5rem_minmax(0,1fr)] lg:grid-cols-[2rem_minmax(0,1fr)_auto_auto] gap-x-3 gap-y-2 items-center">
        <span className="font-mono text-label-sm text-ufc-gray-2 self-start lg:self-center">
          {String(rank).padStart(2, "0")}
        </span>
        <Link
          href={`/events/${spot.eventId}/fights/${spot.fightId}`}
          className="min-w-0 block after:absolute after:inset-0 after:content-['']"
        >
          <span className="block font-display text-lg leading-none text-white break-words lg:truncate" title={spot.label}>
            {spot.label.toUpperCase()}
          </span>
          <span className="block font-mono text-label-sm text-ufc-gray-2 mt-1 break-words lg:truncate" title={sub}>
            {sub}
          </span>
        </Link>
        <dl className="col-span-2 lg:col-span-1 grid grid-cols-3 lg:grid-cols-[repeat(6,5.25rem)] gap-x-3 gap-y-2">
          <Metric label="PRICE">{formatOdds(spot.price, settings.oddsFormat)}</Metric>
          <Metric label="MODEL">{formatPct(spot.modelProb)}</Metric>
          <Metric label={spot.devigged ? "FAIR" : "IMPLIED"}>{formatPct(spot.fairProb)}</Metric>
          <Metric label="EDGE">
            <span className={`font-bold ${edgeTone(spot.edge)}`}>{formatEdge(spot.edge)}</span>
          </Metric>
          <Metric label="EV / $100">
            <span className={spot.ev > 0 ? "text-ufc-teal" : spot.ev < 0 ? "text-ufc-red" : undefined}>
              {formatSignedMoney(spot.evPer100)}
            </span>
          </Metric>
          <Metric label="STAKE">
            <span data-testid="value-stake">
              <StakeCell a={a} />
            </span>
          </Metric>
        </dl>
        <AddToParlay pick={spotPick(spot)} subject={pick} className="relative z-10 pointer-events-none [&>*]:pointer-events-auto col-span-2 lg:col-span-1 lg:max-w-[12rem]" />
      </div>
    </li>
  );
}
