"use client";

import Link from "next/link";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useBankroll, type BankrollPrefs } from "@/lib/useBankroll";
import {
  MAX_DECIMAL,
  MIN_DECIMAL,
  assess,
  devig2,
  edgeTone,
  formatMoney,
  formatEdgePoints,
  formatOdds,
  formatPct,
  formatSignedMoney,
  impliedProb,
  normalizeSelection,
  overround2,
  parseOddsInput,
  type NoBetReason,
  type OddsMarket,
} from "@/lib/odds";
import type { BetView, BetsResponse } from "@/lib/bets";

/** One leg to log, as the caller knows it. */
export interface LogBetLeg {
  fightId: number;
  /** `ml:<fighterId>` or a pick text / `bet:<normalized pick>`. */
  selection: string;
  market: OddsMarket;
  label: string;
  /** e.g. "Ashcombe vs Halvorsen", shown under the label. */
  matchup?: string;
  /** Optional: event of the fight, shown after the matchup. */
  eventName?: string | null;
  /** Optional: event id, for the fight link shown when no matchup is known. */
  eventId?: number | null;
  /**
   * Price to prefill (decimal), or null to ask for one. Logged exactly as
   * given unless the price text is edited.
   */
  odds: number | null;
}

/**
 * Fight the surrounding page is about (the fight page provides it). Legs on
 * this fight that carry no matchup of their own show this one, so every
 * LOG BET on the page names the fight without each caller passing it.
 */
export interface LogBetFightInfo {
  fightId: number;
  eventId: number | null;
  /** "A vs B". */
  matchup: string;
  eventName: string | null;
}

export const LogBetFightContext = createContext<LogBetFightInfo | null>(null);

interface Props {
  legs: LogBetLeg[];
  /** Stake to prefill (currency), or null. */
  defaultStake: number | null;
  /** Model probability of the whole bet, stored with it. */
  modelProbability: number | null;
  onClose: () => void;
  /** Called after the bet was saved. */
  onLogged?: (bet: BetView) => void;
  /**
   * Optional: "A vs B" (or "A vs B · Event") for legs that carry no matchup
   * of their own. Without it, and without a LogBetFightContext for the
   * fight, the leg shows a link to the fight by id.
   */
  matchup?: string | null;
  /**
   * Optional (single bets): the market's fair probability for this side,
   * vig removed, shown next to the price's implied probability.
   */
  fairProbability?: number | null;
  /**
   * Optional (single bets): current decimal price of the other side from the
   * same book. With the prefilled price it gives the fair probability when
   * fairProbability is not passed (only for a market with a margin of 0 or more).
   */
  opposingOdds?: number | null;
  /**
   * Optional (parlays): the slip has same-fight legs, so the product of its
   * leg probabilities is wrong. The dialog shows the model, edge and EV as
   * unreliable, recommends no stake and stores no model probability.
   */
  correlated?: boolean;
}

/** Shown in place of a figure built on the product of correlated legs. */
export const UNRELIABLE_CORRELATED = "UNRELIABLE (CORRELATED LEGS)";

/* ---------- Pure helpers (exported for tests) ---------- */

function validDecimal(d: number | null | undefined): d is number {
  return typeof d === "number" && Number.isFinite(d) && d >= MIN_DECIMAL && d <= MAX_DECIMAL;
}

/** Text a prefilled price starts as, in the user's odds format. */
export function prefillText(odds: number | null, format: BankrollPrefs["oddsFormat"]): string {
  return validDecimal(odds) ? formatOdds(odds, format) : "";
}

/**
 * Decimal price to log for a leg. While the field still shows the prefilled
 * text, the prefilled decimal is kept exactly (1.17 stays 1.17, never
 * 1.17 -> -588 -> 1.1701). Typed text is parsed once: decimal as typed,
 * American converted once.
 */
export function resolvePrice(text: string, prefill: string, prefillOdds: number | null): number | null {
  if (validDecimal(prefillOdds) && text === prefill) return prefillOdds;
  return parseOddsInput(text)?.decimal ?? null;
}

/** Decimal price with at least 2 and at most 4 decimals: 2.50, 1.17, 1.1701. */
export function formatDecimalPrice(d: number): string {
  if (!Number.isFinite(d)) return "N/A";
  const four = d.toFixed(4).replace(/0+$/, "");
  const decimals = Math.max(2, four.length - four.indexOf(".") - 1);
  return d.toFixed(Math.min(4, decimals));
}

/** Fair probability for one side: passed in, or de-vigged from the prefilled price and the other side's. */
export function fairFor(
  fairProbability: number | null | undefined,
  prefillOdds: number | null | undefined,
  opposingOdds: number | null | undefined
): number | null {
  if (typeof fairProbability === "number" && fairProbability > 0 && fairProbability < 1) return fairProbability;
  if (validDecimal(prefillOdds) && validDecimal(opposingOdds) && overround2(prefillOdds, opposingOdds) >= 0) {
    return devig2(prefillOdds, opposingOdds);
  }
  return null;
}

export interface PriceValue {
  model: number | null;
  /** True for a slip with same-fight legs: model, edge, EV and stake are not to be trusted. */
  correlated: boolean;
  /** Probability implied by the price taken, vig included. */
  implied: number | null;
  fair: number | null;
  /**
   * Model minus the fair probability when `devigged` (the value panel's
   * edge), else model minus implied at the price taken. Same sign as EV.
   */
  edge: number | null;
  /** True when the edge is against the fair (de-vigged) probability. */
  devigged: boolean;
  /** Expected profit per unit staked at the price taken. */
  ev: number | null;
  /** Kelly stake at the price taken under the bankroll settings. */
  kellyStake: number | null;
  noBet: NoBetReason | "CORRELATED LEGS" | null;
}

/** Model probability stored with the bet: none for a correlated slip or an out-of-range value. */
export function storedModelProbability(model: number | null | undefined, correlated: boolean): number | null {
  if (correlated) return null;
  return typeof model === "number" && model > 0 && model < 1 ? model : null;
}

/**
 * Model, implied, edge and EV at the price being typed, via assess() with
 * no de-vig: a price you took is never de-vigged against another source.
 * When the market's fair probability is known (a single moneyline the value
 * panel de-vigs), the edge is model minus fair, as on the value panel, as
 * long as it has the sign of EV at the price typed; otherwise it is model
 * minus implied (EDGE VS IMPLIED).
 * A correlated slip gets no model figures and no stake (CORRELATED LEGS).
 */
export function priceValue(
  model: number | null | undefined,
  decimal: number | null,
  settings: Pick<BankrollPrefs, "bankroll" | "kellyFraction" | "maxStakePct">,
  fair: number | null,
  correlated = false
): PriceValue {
  const m = storedModelProbability(model, correlated);
  const implied = decimal !== null && validDecimal(decimal) ? impliedProb(decimal) : null;
  if (correlated) {
    return { model: null, correlated, implied, fair, edge: null, devigged: false, ev: null, kellyStake: null, noBet: "CORRELATED LEGS" };
  }
  if (decimal === null || !validDecimal(decimal)) {
    return { model: m, correlated, implied: null, fair, edge: null, devigged: false, ev: null, kellyStake: null, noBet: "NO PRICE" };
  }
  const a = assess(m, decimal, settings);
  const fairEdge = m !== null && fair !== null && a?.ev != null ? m - fair : null;
  const devigged = fairEdge !== null && a?.ev != null && a.ev > 0 === fairEdge > 0;
  return {
    model: m,
    correlated,
    implied: impliedProb(decimal),
    fair,
    edge: devigged ? fairEdge : (a?.edge ?? null),
    devigged,
    ev: a?.ev ?? null,
    kellyStake: a && !a.noBet ? a.stake : null,
    noBet: a ? a.noBet : "NO PRICE",
  };
}

export interface StakeWarnings {
  /** Cap amount (bankroll x max stake %) when the stake is above it. */
  aboveCap: number | null;
  /** Bankroll when the stake is above it. */
  aboveBankroll: number | null;
}

/** Warnings only, never a block: above the Kelly cap of the bankroll settings, or above the bankroll. */
export function stakeWarnings(
  stake: number | null,
  settings: Pick<BankrollPrefs, "bankroll" | "maxStakePct">
): StakeWarnings {
  if (stake === null || !(stake > 0)) return { aboveCap: null, aboveBankroll: null };
  const cap = Math.floor(settings.bankroll * settings.maxStakePct * 100) / 100;
  return {
    aboveCap: stake > cap + 1e-9 ? cap : null,
    aboveBankroll: stake > settings.bankroll + 1e-9 ? settings.bankroll : null,
  };
}

/** Ledger key of a selection, normalized the way POST /api/bets stores it. */
export function selectionKey(fightId: number, selection: string): string {
  const sel = /^ml:/i.test(selection)
    ? selection.toLowerCase()
    : normalizeSelection(selection.replace(/^bet:/i, ""));
  return `${fightId}|${sel}`;
}

/** Open bets with exactly the same legs (same fights and selections) and kind. */
export function findDuplicateBets(
  legs: readonly Pick<LogBetLeg, "fightId" | "selection">[],
  bets: readonly Pick<BetView, "id" | "kind" | "status" | "legs" | "stake" | "odds">[]
): Pick<BetView, "id" | "kind" | "status" | "legs" | "stake" | "odds">[] {
  const want = [...new Set(legs.map((l) => selectionKey(l.fightId, l.selection)))].sort().join(",");
  const kind = legs.length > 1 ? "parlay" : "single";
  return bets.filter(
    (b) =>
      b.status === "open" &&
      b.kind === kind &&
      [...new Set(b.legs.map((l) => selectionKey(l.fightId, l.selection)))].sort().join(",") === want
  );
}

/** What names a leg's fight: its matchup, the dialog's, or the page's fight; else a link by id. */
export function legFight(
  leg: Pick<LogBetLeg, "fightId" | "matchup" | "eventName" | "eventId">,
  matchupProp: string | null | undefined,
  ctx: LogBetFightInfo | null
): { matchup: string | null; eventName: string | null; href: string | null } {
  const sameFight = ctx !== null && ctx.fightId === leg.fightId ? ctx : null;
  const matchup = leg.matchup || matchupProp || sameFight?.matchup || null;
  const rawEvent = leg.eventName ?? sameFight?.eventName ?? null;
  // Skip the event name when the matchup text already carries it.
  const eventName =
    rawEvent && !(matchup && matchup.toUpperCase().includes(rawEvent.toUpperCase())) ? rawEvent : null;
  const eventId = leg.eventId ?? sameFight?.eventId ?? null;
  return { matchup, eventName, href: eventId !== null ? `/events/${eventId}/fights/${leg.fightId}` : null };
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function parseStake(text: string): number | null {
  const s = text.trim().replace(/[$,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 && n <= 10_000_000 ? n : null;
}

const INPUT =
  "w-full min-w-0 bg-ufc-darker border border-ufc-gray-1 text-white font-mono text-body-sm px-3 py-2 placeholder:text-ufc-gray-2 focus:border-ufc-gold aria-[invalid=true]:border-ufc-red";
const BTN_PRIMARY =
  "border border-ufc-gold bg-ufc-gold text-ufc-black font-mono text-label-sm px-4 py-2 transition-colors duration-fast ease-mech hover:bg-white hover:border-white disabled:opacity-50";
const BTN_SECONDARY =
  "border border-ufc-border text-ufc-gray-1 font-mono text-label-sm px-4 py-2 transition-colors duration-fast ease-mech hover:text-white hover:border-white";

/**
 * Modal that confirms the stake and the price of each leg, then logs the bet
 * to the ledger (POST /api/bets). Focus moves to the stake field, Tab and
 * Shift+Tab stay inside the dialog, Escape or the backdrop closes it, and
 * focus goes back to the element that opened it.
 *
 * Mount it only while open: `{open && <LogBetDialog ... />}`.
 */
export default function LogBetDialog({
  legs,
  defaultStake,
  modelProbability,
  onClose,
  onLogged,
  matchup = null,
  fairProbability = null,
  opposingOdds = null,
  correlated = false,
}: Props) {
  const id = useId();
  const { settings } = useBankroll();
  const fightCtx = useContext(LogBetFightContext);
  const panelRef = useRef<HTMLDivElement>(null);
  const stakeRef = useRef<HTMLInputElement>(null);
  const [stakeText, setStakeText] = useState(defaultStake && defaultStake > 0 ? String(defaultStake) : "");
  // The prefilled texts, fixed at open: while a field still shows its
  // prefill, the leg's decimal price is logged exactly as given.
  const [prefills] = useState(() => legs.map((l) => prefillText(l.odds, settings.oddsFormat)));
  const [prices, setPrices] = useState(prefills);
  const [duplicates, setDuplicates] = useState<ReturnType<typeof findDuplicateBets>>([]);
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logged, setLogged] = useState<BetView | null>(null);

  // Remember the opener, focus the stake field, restore focus on unmount.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    stakeRef.current?.focus();
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      if (opener && opener.isConnected) opener.focus();
    };
  }, []);

  // Warn (never block) when an identical bet is already open in the ledger.
  const dupKey = legs.map((l) => selectionKey(l.fightId, l.selection)).join(",");
  useEffect(() => {
    const ctrl = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/bets?status=open&limit=200", { signal: ctrl.signal });
        if (!res.ok) return;
        const json = (await res.json()) as BetsResponse;
        setDuplicates(findDuplicateBets(legs, Array.isArray(json?.bets) ? json.bets : []));
      } catch {
        // No warning when the ledger cannot be read.
      }
    })();
    return () => ctrl.abort();
    // dupKey stands for legs: the same selections need no new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dupKey]);

  // Once logged, the confirmation's first control takes focus.
  useEffect(() => {
    if (logged) panelRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [logged]);

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab" || !panelRef.current) return;
    const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => el.offsetParent !== null || el === document.activeElement
    );
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !panelRef.current.contains(document.activeElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !panelRef.current.contains(document.activeElement))) {
      e.preventDefault();
      first.focus();
    }
  }

  const stake = parseStake(stakeText);
  const parsed = prices.map((p, i) => resolvePrice(p, prefills[i], legs[i].odds));
  const combined = parsed.every((p) => p !== null) ? (parsed as number[]).reduce((a, b) => a * b, 1) : null;
  const payout = stake !== null && combined !== null ? stake * combined : null;
  const stakeError = touched && stake === null ? "ENTER A STAKE ABOVE $0 (UP TO 2 DECIMALS)" : null;
  const kind = legs.length > 1 ? "PARLAY" : "SINGLE";
  // The value panel de-vigs moneylines only: other markets keep EDGE VS IMPLIED.
  const fair =
    legs.length === 1 && legs[0].market === "moneyline" ? fairFor(fairProbability, legs[0].odds, opposingOdds) : null;
  const value = priceValue(modelProbability, combined, settings, fair, correlated);
  const warnings = stakeWarnings(stake, settings);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (stake === null || parsed.some((p) => p === null)) {
      // First invalid field in DOM order (prices, then stake). aria-invalid is
      // not rendered yet on the first submit, so look the field up by id.
      const badPrice = parsed.findIndex((p) => p === null);
      const firstBad = badPrice >= 0 ? document.getElementById(`${id}-price-${badPrice}`) : stakeRef.current;
      firstBad?.focus();
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/bets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          stake,
          kind: legs.length > 1 ? "parlay" : "single",
          modelProbability: storedModelProbability(modelProbability, correlated),
          note: note.trim() || null,
          legs: legs.map((l, i) => ({
            fightId: l.fightId,
            selection: l.selection,
            market: l.market,
            label: l.label,
            odds: parsed[i],
          })),
        }),
      });
      const json = (await res.json().catch(() => null)) as (BetView & { error?: string }) | null;
      if (!res.ok || !json) {
        setError((json?.error ?? `Save failed (${res.status})`).toUpperCase());
        return;
      }
      setLogged(json);
      onLogged?.(json);
    } catch {
      setError("SAVE FAILED: NETWORK ERROR");
    } finally {
      setBusy(false);
    }
  }

  const dialog = (
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/80 p-4 overflow-y-auto"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-desc`}
        onKeyDown={handleKeyDown}
        data-testid="log-bet-dialog"
        className="w-full max-w-md border-2 border-white bg-ufc-dark p-5 my-auto"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-label-sm text-ufc-gold">LEDGER · {kind}</div>
            <h2 id={`${id}-title`} className="font-display text-display-md text-white mt-1">
              {logged ? "BET LOGGED" : "LOG BET"}
            </h2>
          </div>
          <button type="button" onClick={onClose} className={`${BTN_SECONDARY} px-3`}>
            CLOSE<span className="sr-only"> dialog</span>
          </button>
        </div>

        <p id={`${id}-desc`} className="font-mono text-label-sm text-ufc-gray-2 mt-2">
          {logged
            ? `${formatMoney(logged.stake)} AT ${formatOdds(logged.odds, settings.oddsFormat)} IS IN YOUR LEDGER. IT SETTLES WHEN THE RESULT IS IN.`
            : "CONFIRM THE STAKE AND THE PRICE YOU GOT. PRICES TAKE +150, -200 OR 2.50."}
        </p>

        {logged ? (
          <div className="flex flex-wrap gap-2 mt-5">
            <Link href="/ledger" data-autofocus className={BTN_PRIMARY}>
              VIEW LEDGER
            </Link>
            <button type="button" onClick={onClose} className={BTN_SECONDARY}>
              DONE
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="mt-4">
            <ol className="space-y-3">
              {legs.map((leg, i) => {
                const bad = touched && parsed[i] === null;
                const inputId = `${id}-price-${i}`;
                return (
                  <li key={`${leg.fightId}-${leg.selection}`} className="border border-ufc-border p-3 min-w-0">
                    <div className="font-display text-display-sm text-white leading-none break-words">
                      {leg.label.toUpperCase()}
                    </div>
                    <LegFightLine fight={legFight(leg, matchup, fightCtx)} fightId={leg.fightId} />
                    <label htmlFor={inputId} className="block font-mono text-label-sm text-ufc-gray-2 mt-3 mb-1">
                      PRICE TAKEN<span className="sr-only"> for {leg.label}</span>
                    </label>
                    <input
                      id={inputId}
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={prices[i]}
                      placeholder="+150 / 2.50"
                      onChange={(e) => setPrices((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))}
                      aria-invalid={bad ? true : undefined}
                      aria-describedby={`${inputId}-msg`}
                      data-testid="log-bet-price"
                      className={INPUT}
                    />
                    {/* Keyed so an error mounts a fresh role=alert node. */}
                    {bad ? (
                      <p key="error" id={`${inputId}-msg`} role="alert" className="font-mono text-label-sm mt-1 text-ufc-red">
                        USE +150, -200 OR 2.50 (1.01 TO 1001)
                      </p>
                    ) : (
                      <p key="hint" id={`${inputId}-msg`} className="font-mono text-label-sm mt-1 text-ufc-gray-2">
                        {parsed[i] !== null
                          ? `= ${formatOdds(parsed[i] as number, "american")} / ${formatDecimalPrice(parsed[i] as number)}`
                          : "NO PRICE YET"}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>

            <div className="grid grid-cols-2 gap-3 mt-4">
              <div className="min-w-0">
                <label htmlFor={`${id}-stake`} className="block font-mono text-label-sm text-ufc-gray-2 mb-1">
                  STAKE ($)
                </label>
                <input
                  ref={stakeRef}
                  id={`${id}-stake`}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={stakeText}
                  onChange={(e) => setStakeText(e.target.value)}
                  aria-invalid={stakeError ? true : undefined}
                  aria-describedby={`${id}-stake-msg`}
                  data-testid="log-bet-stake"
                  className={INPUT}
                />
              </div>
              <div className="min-w-0">
                <div className="font-mono text-label-sm text-ufc-gray-2 mb-1">RETURNS</div>
                {/* Not a live region: it would re-announce on every keystroke. */}
                <div className="font-mono text-mono-data text-white tabular-nums py-2">
                  {payout !== null ? formatMoney(Math.round(payout * 100) / 100) : "-"}
                  {payout !== null && stake !== null && (
                    <span className="block font-mono text-label-sm text-ufc-gray-2">
                      PROFIT {formatSignedMoney(payout - stake)}
                    </span>
                  )}
                </div>
              </div>
            </div>
            {stakeError ? (
              <p key="error" id={`${id}-stake-msg`} role="alert" className="font-mono text-label-sm mt-1 text-ufc-red">
                {stakeError}
              </p>
            ) : (
              <p key="hint" id={`${id}-stake-msg`} className="font-mono text-label-sm mt-1 text-ufc-gray-2">
                {correlated
                  ? "NO SUGGESTED STAKE (CORRELATED LEGS)"
                  : defaultStake && defaultStake > 0
                    ? `SUGGESTED ${formatMoney(defaultStake)} (KELLY, YOUR BANKROLL SETTINGS)`
                    : "NO SUGGESTED STAKE"}
              </p>
            )}
            {/* Warnings, not errors: the bet can still be logged. Each mounts
                once when its condition starts, so it is announced once. */}
            {warnings.aboveBankroll !== null ? (
              <Warning key="bankroll" testId="log-bet-warn-bankroll">
                STAKE IS MORE THAN YOUR {formatMoney(warnings.aboveBankroll)} BANKROLL.
              </Warning>
            ) : warnings.aboveCap !== null ? (
              <Warning key="cap" testId="log-bet-warn-cap">
                STAKE IS ABOVE YOUR KELLY CAP OF {formatMoney(warnings.aboveCap)} ({formatPct(settings.maxStakePct)} OF
                BANKROLL).
              </Warning>
            ) : null}

            <ValueGrid value={value} stake={stake} single={legs.length === 1} />

            <label htmlFor={`${id}-note`} className="block font-mono text-label-sm text-ufc-gray-2 mt-3 mb-1">
              NOTE (OPTIONAL)
            </label>
            <input
              id={`${id}-note`}
              type="text"
              autoComplete="off"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={INPUT}
            />

            {legs.length > 1 && combined !== null && (
              <p className="font-mono text-label-sm text-ufc-gray-1 mt-3">
                COMBINED PRICE {formatOdds(combined, settings.oddsFormat)} · {legs.length} LEGS
              </p>
            )}
            {duplicates.length > 0 && (
              <Warning testId="log-bet-warn-duplicate">
                {duplicateText(duplicates, settings.oddsFormat)}
              </Warning>
            )}
            {error && (
              <p role="alert" className="font-mono text-label-sm text-ufc-red mt-3">
                {error}
              </p>
            )}

            <div className="flex flex-wrap gap-2 mt-5">
              <button type="submit" disabled={busy} className={BTN_PRIMARY} data-testid="log-bet-submit">
                {busy ? "LOGGING" : "LOG BET"}
              </button>
              <button type="button" onClick={onClose} className={BTN_SECONDARY}>
                CANCEL
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );

  return typeof document === "undefined" ? null : createPortal(dialog, document.body);
}

/** "YOU ALREADY HAVE AN OPEN BET ON THIS ($40 AT +124). LOGGING AGAIN ADDS ANOTHER BET." */
export function duplicateText(
  bets: readonly Pick<BetView, "stake" | "odds">[],
  format: BankrollPrefs["oddsFormat"]
): string {
  const what = bets.length === 1 ? "AN OPEN BET" : `${bets.length} OPEN BETS`;
  const list = bets
    .slice(0, 3)
    .map((b) => `${formatMoney(b.stake)} AT ${formatOdds(b.odds, format)}`)
    .join(", ");
  const more = bets.length > 3 ? ", ..." : "";
  return `YOU ALREADY HAVE ${what} ON THIS (${list}${more}). LOGGING AGAIN ADDS ANOTHER BET.`;
}

function Warning({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <p role="alert" data-testid={testId} className="font-mono text-label-sm text-ufc-gold mt-2">
      WARNING: {children}
    </p>
  );
}

function LegFightLine({
  fight,
  fightId,
}: {
  fight: ReturnType<typeof legFight>;
  fightId: number;
}) {
  const cls = "font-mono text-label-sm text-ufc-gray-2 mt-1 break-words";
  if (fight.matchup) {
    return (
      <div className={cls} data-testid="log-bet-matchup">
        {fight.matchup.toUpperCase()}
        {fight.eventName && ` · ${fight.eventName.toUpperCase()}`}
      </div>
    );
  }
  return (
    <div className={cls} data-testid="log-bet-matchup">
      {fight.href ? (
        <Link href={fight.href} className="underline underline-offset-2 hover:text-white">
          FIGHT #{fightId}
        </Link>
      ) : (
        `FIGHT #${fightId}`
      )}
      {fight.eventName && ` · ${fight.eventName.toUpperCase()}`}
    </div>
  );
}

function Cell({ label, children, sub }: { label: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="font-mono text-label-sm text-ufc-gray-2">{label}</dt>
      <dd className="font-mono text-body-sm tabular-nums text-white mt-0.5 break-words">
        {children}
        {sub && <span className="block font-mono text-label-sm text-ufc-gray-2">{sub}</span>}
      </dd>
    </div>
  );
}

/** The app's one edge precision (odds.ts formatEdgePoints): "+14 PTS", "+0.4 PTS". */
function signedPts(edge: number): string {
  return `${formatEdgePoints(edge)} PTS`;
}

/** Edge cell label and note: EDGE against the fair price (as the value panel), else EDGE VS IMPLIED. */
export function edgeLabel(value: Pick<PriceValue, "devigged">): { label: string; sub: string } {
  return value.devigged
    ? { label: "EDGE", sub: "MODEL - FAIR · VIG REMOVED" }
    : { label: "EDGE VS IMPLIED", sub: "MODEL - IMPLIED" };
}

/** A figure that cannot be trusted on a correlated slip, greyed out. */
function Unreliable() {
  return <span className="text-ufc-gray-1" data-unreliable="true">{UNRELIABLE_CORRELATED}</span>;
}

/**
 * Model %, fair and implied %, edge, EV and the verdict at the price being
 * typed. Not a live region: it changes on every keystroke.
 */
export function ValueGrid({ value, stake, single }: { value: PriceValue; stake: number | null; single: boolean }) {
  const evTone = value.ev === null ? "" : value.ev > 0 ? "text-ufc-teal" : value.ev < 0 ? "text-ufc-red" : "";
  return (
    <div className="border border-ufc-border p-3 mt-4" data-testid="log-bet-value">
      <div className="font-mono text-label-sm text-ufc-gold">AT THIS PRICE</div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 mt-2">
        <Cell label="MODEL">
          {value.correlated ? <Unreliable /> : value.model !== null ? formatPct(value.model) : "N/A"}
        </Cell>
        <Cell label="IMPLIED" sub="VIG INCLUDED">
          {value.implied !== null ? formatPct(value.implied) : "N/A"}
        </Cell>
        {single && (
          <Cell label="MARKET FAIR" sub={value.fair !== null ? "VIG REMOVED" : undefined}>
            {value.fair !== null ? formatPct(value.fair) : "N/A"}
          </Cell>
        )}
        <Cell label={edgeLabel(value).label} sub={value.correlated ? undefined : edgeLabel(value).sub}>
          {value.correlated ? (
            <Unreliable />
          ) : (
            <span className={`font-bold ${edgeTone(value.edge)}`} data-testid="log-bet-edge">
              {value.edge !== null ? signedPts(value.edge) : "N/A"}
            </span>
          )}
        </Cell>
        <Cell
          label="EV PER $100"
          sub={value.ev !== null && stake !== null ? `${formatSignedMoney(value.ev * stake)} ON YOUR STAKE` : undefined}
        >
          {value.correlated ? (
            <Unreliable />
          ) : (
            <span className={evTone}>{value.ev !== null ? formatSignedMoney(value.ev * 100) : "N/A"}</span>
          )}
        </Cell>
        <Cell label="STAKE" sub={value.noBet ? undefined : "KELLY AT THIS PRICE"}>
          {value.noBet ? (
            <span>
              <span className="text-ufc-red font-bold">NO BET</span>
              <span className="block font-mono text-label-sm text-ufc-gray-2">{value.noBet}</span>
            </span>
          ) : (
            <span className="text-ufc-teal font-bold">
              {value.kellyStake !== null ? formatMoney(value.kellyStake) : "N/A"}
            </span>
          )}
        </Cell>
      </dl>
    </div>
  );
}

/** Outline button that opens the dialog; shared look for every LOG BET entry point. */
export const LOG_BET_BUTTON =
  "border border-ufc-gold text-ufc-gold font-mono text-label-sm px-3 py-2 transition-colors duration-fast ease-mech hover:bg-ufc-gold hover:text-ufc-black disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-ufc-gold";
