"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useBankroll } from "@/lib/useBankroll";
import { formatMoney, formatOdds, formatSignedMoney, parseOddsInput, type OddsMarket } from "@/lib/odds";
import type { BetView } from "@/lib/bets";

/** One leg to log, as the caller knows it. */
export interface LogBetLeg {
  fightId: number;
  /** `ml:<fighterId>` or a pick text / `bet:<normalized pick>`. */
  selection: string;
  market: OddsMarket;
  label: string;
  /** e.g. "Ashcombe vs Halvorsen", shown under the label. */
  matchup?: string;
  /** Price to prefill (decimal), or null to ask for one. */
  odds: number | null;
}

interface Props {
  legs: LogBetLeg[];
  /** Stake to prefill (currency), or null. */
  defaultStake: number | null;
  /** Model probability of the whole bet, stored with it. */
  modelProbability: number | null;
  onClose: () => void;
  /** Called after the bet was saved. */
  onLogged?: (bet: BetView) => void;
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
export default function LogBetDialog({ legs, defaultStake, modelProbability, onClose, onLogged }: Props) {
  const id = useId();
  const { settings } = useBankroll();
  const panelRef = useRef<HTMLDivElement>(null);
  const stakeRef = useRef<HTMLInputElement>(null);
  const [stakeText, setStakeText] = useState(defaultStake && defaultStake > 0 ? String(defaultStake) : "");
  const [prices, setPrices] = useState(() =>
    legs.map((l) => (l.odds !== null ? formatOdds(l.odds, settings.oddsFormat) : ""))
  );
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
  const parsed = prices.map((p) => parseOddsInput(p)?.decimal ?? null);
  const combined = parsed.every((p) => p !== null) ? (parsed as number[]).reduce((a, b) => a * b, 1) : null;
  const payout = stake !== null && combined !== null ? stake * combined : null;
  const stakeError = touched && stake === null ? "ENTER A STAKE ABOVE $0 (UP TO 2 DECIMALS)" : null;
  const kind = legs.length > 1 ? "PARLAY" : "SINGLE";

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
          modelProbability:
            modelProbability !== null && modelProbability > 0 && modelProbability < 1 ? modelProbability : null,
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
                    {leg.matchup && (
                      <div className="font-mono text-label-sm text-ufc-gray-2 mt-1 break-words">
                        {leg.matchup.toUpperCase()}
                      </div>
                    )}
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
                          ? `= ${formatOdds(parsed[i] as number, "american")} / ${(parsed[i] as number).toFixed(2)}`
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
                {defaultStake && defaultStake > 0
                  ? `SUGGESTED ${formatMoney(defaultStake)} (KELLY, YOUR BANKROLL SETTINGS)`
                  : "NO SUGGESTED STAKE"}
              </p>
            )}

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

/** Outline button that opens the dialog; shared look for every LOG BET entry point. */
export const LOG_BET_BUTTON =
  "border border-ufc-gold text-ufc-gold font-mono text-label-sm px-3 py-2 transition-colors duration-fast ease-mech hover:bg-ufc-gold hover:text-ufc-black disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-ufc-gold";
