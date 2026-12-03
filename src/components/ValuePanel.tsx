"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import BankrollSettings from "@/components/BankrollSettings";
import LineSparkline from "@/components/LineSparkline";
import LogBetDialog, { LOG_BET_BUTTON } from "@/components/LogBetDialog";
import OddsInput from "@/components/OddsInput";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorState } from "@/components/ui/ErrorState";
import { useBankroll, type BankrollPrefs } from "@/lib/useBankroll";
import { addToParlay, type SlipMarketRef } from "@/lib/slipStore";
import {
  assess,
  devig2,
  devigBlocker,
  edgeTier,
  formatAge,
  formatEdgePoints,
  formatMoney,
  formatOdds,
  formatPct,
  formatSignedMoney,
  kellyLabel,
  overround2,
  type Assessment,
  type OddsLine,
  type OddsMarket,
  type OddsPoint,
  type OddsResponse,
} from "@/lib/odds";

/* ---------- client helpers shared with RecommendedBet ---------- */

export interface NewOdds {
  fightId: number;
  market: OddsMarket;
  odds: number;
  fighterId?: number;
  selection?: string;
  label?: string;
}

/** POSTs a manual price. Resolves to an error message, or null on success. */
export async function saveOdds(body: NewOdds): Promise<string | null> {
  try {
    const res = await fetch("/api/odds", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return null;
    const json = (await res.json().catch(() => null)) as { error?: string } | null;
    return json?.error ?? `Save failed (${res.status})`;
  } catch {
    return "Save failed: network error";
  }
}

/** DELETEs a manual price. Resolves to an error message, or null on success. */
export async function deleteOdds(id: number): Promise<string | null> {
  try {
    const res = await fetch(`/api/odds?id=${id}`, { method: "DELETE" });
    if (res.ok) return null;
    const json = (await res.json().catch(() => null)) as { error?: string } | null;
    return json?.error ?? `Delete failed (${res.status})`;
  } catch {
    return "Delete failed: network error";
  }
}

export function sourceLabel(p: OddsPoint): string {
  const src = p.source === "manual" ? "YOUR PRICE" : p.source.toUpperCase();
  return p.book ? `${src} · ${p.book.toUpperCase()}` : src;
}

/**
 * Text colour for an edge, by the number shown (edgePoints in odds.ts):
 * teal from +2, red from -2, gray between.
 */
export function edgeTone(e: number | null): string {
  const tier = edgeTier(e);
  if (tier === "none") return "text-ufc-gray-2";
  if (tier === "positive") return "text-ufc-teal";
  if (tier === "negative") return "text-ufc-red";
  return "text-ufc-gray-1";
}

/** "+14 PTS", "-2 PTS", "+0.4 PTS": whole points, the app's one edge precision. */
export function formatEdge(e: number): string {
  return `${formatEdgePoints(e)} PTS`;
}

/* ---------- ADD TO PARLAY ---------- */

export const ADD_TO_PARLAY_BUTTON =
  "border border-ufc-border text-ufc-gray-1 font-mono text-label-sm px-3 py-2 transition-colors duration-fast ease-mech hover:text-white hover:border-white disabled:opacity-50";

/**
 * ADD TO PARLAY for one pick: adds its leg to the stored parlay slip
 * (src/lib/slipStore.ts) and confirms in a status region with a link to
 * /parlay. `subject` names the pick for screen readers.
 */
export function AddToParlay({
  pick,
  subject,
  className = "",
}: {
  pick: SlipMarketRef;
  subject: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  async function handleClick() {
    setBusy(true);
    setResult(null);
    const outcome = await addToParlay(pick);
    setBusy(false);
    setResult({ ok: outcome.ok, message: outcome.message });
  }

  return (
    <div className={`min-w-0 ${className}`}>
      <button type="button" onClick={handleClick} disabled={busy} className={ADD_TO_PARLAY_BUTTON}>
        {busy ? "ADDING" : "ADD TO PARLAY"}
        <span className="sr-only"> {subject}</span>
      </button>
      <p role="status" className="font-mono text-label-sm mt-1 break-words empty:mt-0">
        {result && (
          <>
            <span className={result.ok ? "text-ufc-teal" : "text-ufc-red"}>{result.message}</span>{" "}
            <Link
              href="/parlay"
              className="text-ufc-gold underline underline-offset-2 transition-colors duration-fast ease-mech hover:text-white"
            >
              VIEW SLIP
            </Link>
          </>
        )}
      </p>
    </div>
  );
}

/* ---------- panel ---------- */

export interface ValueSide {
  id: number;
  name: string;
  /** AI model probability for this side, or null when the AI has not analysed the fight. */
  modelProb: number | null;
}

interface Props {
  fightId: number;
  sides: [ValueSide, ValueSide];
  odds: OddsResponse | null;
  status: "loading" | "error" | "ready";
  onRetry: () => void;
  /** Called after a price is added or removed, to reload odds. */
  onChanged: () => void;
  /** Epoch ms the odds were fetched at, for "2 H AGO" ages. */
  now: number;
  /** The fight has a result: show prices but no stakes or entry. */
  settled: boolean;
}

export default function ValuePanel({ fightId, sides, odds, status, onRetry, onChanged, now, settled }: Props) {
  const { settings, save, reset } = useBankroll();
  const [editing, setEditing] = useState(false);

  const meta = `MODEL vs MARKET · ${kellyLabel(settings.kellyFraction)} KELLY · ${formatPct(settings.maxStakePct)} CAP · BANKROLL ${formatMoney(settings.bankroll)}`;

  return (
    <section aria-labelledby={`value-${fightId}`}>
      <div className="section-rule flex-wrap gap-y-1">
        <h2 id={`value-${fightId}`} className="font-display text-display-sm text-white font-normal">
          VALUE
        </h2>
        <span className="section-rule-line-gold min-w-[24px]" />
        <span className="font-mono text-label-sm text-ufc-gray-2 flex flex-wrap items-center gap-x-2">
          <span>{meta}</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            aria-expanded={editing}
            className="font-mono text-label-sm text-ufc-gold underline underline-offset-2 transition-colors duration-fast ease-mech hover:text-white"
          >
            {editing ? "CLOSE" : "EDIT"}
            <span className="sr-only"> bankroll settings</span>
          </button>
        </span>
      </div>

      {editing && (
        <BankrollSettings settings={settings} onSave={save} onReset={reset} onClose={() => setEditing(false)} />
      )}

      {status === "loading" && <Skeleton kind="card" count={1} />}
      {status === "error" && (
        <ErrorState title="Couldn't load odds" body="The odds API returned an error." retry={onRetry} />
      )}
      {status === "ready" && odds && (
        <ValueGrid
          fightId={fightId}
          sides={sides}
          odds={odds}
          settings={settings}
          onChanged={onChanged}
          now={now}
          settled={settled}
        />
      )}

      <p className="font-mono text-label-sm text-ufc-gold mt-3">
        MODEL PROBABILITIES ARE UNCALIBRATED.{" "}
        <Link href="/accuracy" className="underline underline-offset-2 hover:text-white">
          SEE ACCURACY
        </Link>
        .
      </p>
      <p className="font-mono text-label-sm text-ufc-gray-2 mt-1">
        STAKE = {kellyLabel(settings.kellyFraction)} KELLY, CAPPED AT {formatPct(settings.maxStakePct)} OF BANKROLL.
        NO BET WHEN THE EDGE IS NOT POSITIVE. NOT FINANCIAL ADVICE.
      </p>
    </section>
  );
}

function ValueGrid({
  fightId,
  sides,
  odds,
  settings,
  onChanged,
  now,
  settled,
}: {
  fightId: number;
  sides: [ValueSide, ValueSide];
  odds: OddsResponse;
  settings: BankrollPrefs;
  onChanged: () => void;
  now: number;
  settled: boolean;
}) {
  const lines = sides.map((s) => odds.moneyline[String(s.id)] ?? null);
  const currents = lines.map((l) => l?.current ?? null);
  const bothPriced = currents[0] !== null && currents[1] !== null;
  const blocker = bothPriced ? devigBlocker(currents[0] as OddsPoint, currents[1]) : null;
  const margin = bothPriced ? overround2(currents[0]!.odds, currents[1]!.odds) : null;
  // Sides whose model beats the fair price but not the vig (see assess()).
  const vigEaten = sides.filter(
    (side, i) => assess(side.modelProb, currents[i], settings, currents[1 - i])?.vigNote === "VIG EXCEEDS MODEL EDGE"
  );

  return (
    <div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {sides.map((side, i) => (
          <SideCard
            key={side.id}
            fightId={fightId}
            side={side}
            matchup={`${sides[0].name} vs ${sides[1].name}`}
            line={lines[i]}
            opposing={currents[1 - i]}
            settings={settings}
            onChanged={onChanged}
            now={now}
            settled={settled}
          />
        ))}
      </div>
      {margin !== null && (
        <p className="font-mono text-label-sm text-ufc-gray-2 mt-2">{marketNote(blocker, margin)}</p>
      )}
      {vigEaten.map((side) => (
        <p key={side.id} className="font-mono text-label-sm text-ufc-gray-2 mt-1">
          {side.name.toUpperCase()}: THE MODEL BEATS THE FAIR PRICE BUT NOT THE VIG (EV IS NOT POSITIVE), SO THE EDGE
          IS MEASURED AGAINST THE PRICE WITH VIG.
        </p>
      ))}
    </div>
  );
}

/** Footer line on how the two moneyline prices were combined. */
function marketNote(blocker: ReturnType<typeof devigBlocker>, margin: number): string {
  switch (blocker) {
    case null:
      return `BOOK MARGIN ${formatPct(margin)} REMOVED PROPORTIONALLY (BOTH PRICES FROM ONE BOOK, WITHIN AN HOUR).`;
    case "DIFFERENT SOURCES":
      return "VIG NOT REMOVED: THE TWO PRICES COME FROM DIFFERENT SOURCES OR BOOKS. A PRICE YOU ENTER IS NEVER DE-VIGGED AGAINST ANOTHER BOOK'S PRICE.";
    case "PRICES TOO FAR APART":
      return "VIG NOT REMOVED: THE TWO PRICES WERE CAPTURED MORE THAN AN HOUR APART.";
    case "PRICES SUM UNDER 100%":
      return `PRICES SUM UNDER 100% (MARGIN ${formatPct(margin)}), SO VIG IS NOT REMOVED.`;
    default:
      return "VIG NOT REMOVED.";
  }
}

function Metric({ label, children, sub }: { label: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="font-mono text-label-sm text-ufc-gray-2">{label}</dt>
      <dd className="font-mono text-mono-data tabular-nums text-white mt-1 break-words">
        {children}
        {sub && <div className="font-mono text-label-sm text-ufc-gray-2 mt-1">{sub}</div>}
      </dd>
    </div>
  );
}

export function StakeValue({ a, settled }: { a: Assessment | null; settled: boolean }) {
  if (settled) return <span className="text-ufc-gray-2">SETTLED</span>;
  if (!a) return <span className="text-ufc-gray-2">NO PRICE</span>;
  if (a.noBet) {
    return (
      <span>
        <span className="text-ufc-red font-bold">NO BET</span>
        <span className="block font-mono text-label-sm text-ufc-gray-2 mt-1">{a.noBet}</span>
      </span>
    );
  }
  return <span className="text-ufc-teal font-bold">{formatMoney(a.stake)}</span>;
}

function SideCard({
  fightId,
  side,
  matchup,
  line,
  opposing,
  settings,
  onChanged,
  now,
  settled,
}: {
  fightId: number;
  side: ValueSide;
  matchup: string;
  line: OddsLine | null;
  opposing: OddsPoint | null;
  settings: BankrollPrefs;
  onChanged: () => void;
  now: number;
  settled: boolean;
}) {
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [logging, setLogging] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const current = line?.current ?? null;
  const open = line?.open ?? null;
  const fmt = (d: number) => formatOdds(d, settings.oddsFormat);
  const a = assess(side.modelProb, current, settings, opposing);
  const stakePctOfBankroll = a && !a.noBet ? a.stake / settings.bankroll : null;
  const fair = current && opposing && devigBlocker(current, opposing) === null ? devig2(current.odds, opposing.odds) : null;

  async function handleRemove() {
    if (!current) return;
    setRemoving(true);
    setRemoveError(null);
    const err = await deleteOdds(current.id);
    setRemoving(false);
    if (err) {
      setRemoveError(err.toUpperCase());
    } else {
      // The REMOVE button goes away with the price: move focus to this
      // side's line entry so it does not fall to the page.
      cardRef.current?.querySelector<HTMLInputElement>("input")?.focus();
      onChanged();
    }
  }

  const history = line?.history ?? [];
  const movement =
    open && current
      ? history.length > 1
        ? `OPEN ${fmt(open.odds)} → NOW ${fmt(current.odds)}`
        : `ONE PRICE: ${fmt(current.odds)}`
      : "NO PRICE YET";

  return (
    <div ref={cardRef} className="border border-ufc-border p-4 min-w-0">
      <div className="font-display text-display-sm text-white leading-none break-words">
        {side.name.toUpperCase()}
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 mt-3">
        <Metric label="MODEL">{side.modelProb !== null ? formatPct(side.modelProb) : "N/A"}</Metric>
        <Metric
          label="MARKET FAIR"
          sub={a ? (a.devigged ? "VIG REMOVED" : "VIG NOT REMOVED") : undefined}
        >
          {a ? formatPct(a.pMarket) : "N/A"}
        </Metric>
        <Metric label="EDGE">
          <span className={`font-bold ${edgeTone(a?.edge ?? null)}`}>
            {a && a.edge !== null ? formatEdge(a.edge) : "N/A"}
          </span>
        </Metric>
        <Metric
          label="PRICE"
          sub={current ? `${sourceLabel(current)} · ${formatAge(current.capturedAt, now)}` : undefined}
        >
          {current ? fmt(current.odds) : "N/A"}
        </Metric>
        <Metric label="EV PER $100">
          {a && a.ev !== null ? (
            <span className={a.ev > 0 ? "text-ufc-teal" : a.ev < 0 ? "text-ufc-red" : undefined}>
              {formatSignedMoney(a.ev * 100)}
            </span>
          ) : (
            "N/A"
          )}
        </Metric>
        <Metric
          label="STAKE"
          sub={stakePctOfBankroll !== null && !settled ? `${formatPct(stakePctOfBankroll, 2)} OF BANKROLL` : undefined}
        >
          <span data-testid={`stake-${side.id}`}>
            <StakeValue a={a} settled={settled} />
          </span>
        </Metric>
      </dl>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-4">
        <LineSparkline
          prices={history.map((p) => p.odds)}
          label={`Line history for ${side.name}: ${movement.toLowerCase()}`}
        />
        <span className="font-mono text-label-sm text-ufc-gray-1">{movement}</span>
      </div>

      {!settled && (
        <div className="mt-4">
          <div className="flex flex-wrap items-start gap-2 mb-3">
            <button
              type="button"
              onClick={() => setLogging(true)}
              className={LOG_BET_BUTTON}
              data-testid={`log-bet-${side.id}`}
            >
              LOG BET
              <span className="sr-only"> on {side.name} to win</span>
            </button>
            <AddToParlay
              pick={{ fightId, marketId: `ml-${side.id}`, label: `${side.name} to win` }}
              subject={`${side.name} to win`}
              className="flex-1 basis-40"
            />
          </div>
          {logging && (
            <LogBetDialog
              legs={[
                {
                  fightId,
                  selection: `ml:${side.id}`,
                  market: "moneyline",
                  label: side.name,
                  matchup,
                  odds: current?.odds ?? null,
                },
              ]}
              defaultStake={a && !a.noBet ? a.stake : null}
              modelProbability={side.modelProb}
              // Only a market the value panel may de-vig (same source and book, within an hour).
              fairProbability={fair}
              opposingOdds={fair !== null ? (opposing?.odds ?? null) : null}
              onClose={() => setLogging(false)}
            />
          )}
          <OddsInput
            label="ENTER LINE"
            subject={side.name}
            onSubmit={async (decimal) => {
              const err = await saveOdds({ fightId, market: "moneyline", fighterId: side.id, odds: decimal });
              if (!err) onChanged();
              return err;
            }}
          />
          {current?.source === "manual" && (
            <div className="mt-1">
              <button
                type="button"
                onClick={handleRemove}
                disabled={removing}
                className="font-mono text-label-sm text-ufc-gray-1 underline underline-offset-2 transition-colors duration-fast ease-mech hover:text-white disabled:opacity-50"
              >
                {removing ? "REMOVING" : `REMOVE YOUR PRICE ${fmt(current.odds)}`}
              </button>
              {removeError && (
                <p role="alert" className="font-mono text-label-sm text-ufc-red mt-1">
                  {removeError}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
