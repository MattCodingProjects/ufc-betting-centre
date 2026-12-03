"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import BankrollSettings from "@/components/BankrollSettings";
import PageTitle from "@/components/PageTitle";
import LogBetDialog, { LOG_BET_BUTTON, type LogBetLeg } from "@/components/LogBetDialog";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { useBankroll } from "@/lib/useBankroll";
import type { BetView } from "@/lib/bets";
import {
  assess,
  edgeTone,
  formatEdgePoints,
  formatMoney,
  formatOdds,
  formatPct,
  formatSignedMoney,
  kellyLabel,
  parseOddsInput,
  type OddsFormat,
  type OddsMarket,
} from "@/lib/odds";
import {
  combine,
  correlatedFights,
  findConflicts,
  findOpenDuplicate,
  gradeLeg,
  parseStoredSlip,
  SLIP_STORAGE_KEY,
  slipLogModel,
  type FightResult,
  type LegGrade,
  type ParlayFight,
  type SlipLeg,
} from "@/lib/parlay";
import { SLIP_CHANGE_EVENT } from "@/lib/slipStore";
import { slipAnnouncement, slipStatusPhrase, slipSummary } from "@/lib/slipAnnouncement";

const RESULTS_POLL_MS = 20_000;
// Matches the cap enforced by /api/parlay/results.
const MAX_RESULT_IDS = 100;
const DEFAULT_STAKE = "10";
// Visible select labels in the mono label style. The text is written in
// sentence case and shown in capitals, so the accessible name reads as words.
const SELECT_LABEL = "block font-mono text-label-sm text-ufc-gray-2 uppercase mb-1";

/** Ledger market of a slip leg, from its options category. */
function legMarket(leg: SlipLeg): OddsMarket {
  if (leg.selection.startsWith("ml:")) return "moneyline";
  const c = leg.category.toLowerCase();
  return c === "moneyline" || c === "method" || c === "rounds" ? c : "other";
}

const GRADE_TEXT_CLASS: Record<LegGrade, string> = {
  WON: "text-green-400",
  LOST: "text-ufc-red",
  VOID: "text-ufc-gray-1",
  MANUAL: "text-white",
  PENDING: "text-white",
};

const GRADE_BORDER_CLASS: Record<LegGrade, string> = {
  WON: "border-green-500/60",
  LOST: "border-ufc-red/60",
  VOID: "border-ufc-border",
  MANUAL: "border-ufc-gold/60",
  PENDING: "border-ufc-border",
};

const GRADE_BADGE: Record<LegGrade, { label: string; cls: string }> = {
  WON: { label: "WON", cls: "bg-green-500 text-black" },
  LOST: { label: "LOST", cls: "bg-ufc-red-deep text-white" },
  VOID: { label: "VOID", cls: "bg-ufc-gray-2 text-black" },
  MANUAL: { label: "GRADE IT", cls: "bg-ufc-gold text-black" },
  PENDING: { label: "PENDING", cls: "text-ufc-gray-2" },
};

/** Fills prices of legs stored before prices existed, from the options' latest prices. */
function backfillOdds(legs: SlipLeg[], options: ParlayFight[]): SlipLeg[] {
  let changed = false;
  const next = legs.map((leg) => {
    if (leg.odds !== undefined) return leg;
    const fight = options.find((o) => o.fightId === leg.fightId);
    if (!fight) return leg;
    const market = fight.markets.find((m) => m.id === leg.marketId || m.selection === leg.selection);
    changed = true;
    return { ...leg, odds: market?.price?.decimal ?? null };
  });
  return changed ? next : legs;
}

export default function ParlayPage() {
  const { settings, save, reset } = useBankroll();
  const [options, setOptions] = useState<ParlayFight[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [legs, setLegs] = useState<SlipLeg[]>([]);
  const [results, setResults] = useState<FightResult[]>([]);
  // True once the first results response for the slip came back, so the
  // status it implies on load is not announced as a change.
  const [resultsReady, setResultsReady] = useState(false);
  const [selectedFightId, setSelectedFightId] = useState<number | null>(null);
  const [selectedMarketId, setSelectedMarketId] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [editingBankroll, setEditingBankroll] = useState(false);
  const [stakeText, setStakeText] = useState(DEFAULT_STAKE);
  // Set when the stake field is left; cleared once the text is valid again, so
  // the error does not flash while a valid amount is being typed ("25.").
  // Text no amount can start with ("abc") is flagged at once.
  const [stakeChecked, setStakeChecked] = useState(false);
  const [logging, setLogging] = useState(false);
  // The bet the slip was last logged as, and the slip it was logged from
  // (leg ids), so the success line and CLEAR SLIP show only for that slip.
  const [logged, setLogged] = useState<{ bet: BetView; slipKey: string } | null>(null);
  // Open ledger bets, to warn before the same slip is logged twice.
  const [openBets, setOpenBets] = useState<BetView[]>([]);
  const formId = useId();
  const fightSelectRef = useRef<HTMLSelectElement>(null);
  const slipHeadingRef = useRef<HTMLHeadingElement>(null);
  // Where focus goes once the next slip change has rendered, so it is not
  // lost on a disabled ADD button or a removed leg.
  const pendingFocus = useRef<{ kind: "fight" } | { kind: "heading" } | { kind: "remove"; legId: string } | null>(
    null
  );

  async function fetchOptions() {
    setLoading(true);
    setError(false);
    try {
      const r = await fetch("/api/parlay/options");
      if (!r.ok) throw new Error("not ok");
      const data: ParlayFight[] = await r.json();
      setOptions(data);
      setLegs((prev) => backfillOdds(prev, data));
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
      setLegs(parseStoredSlip(localStorage.getItem(SLIP_STORAGE_KEY)));
    } catch {
      // storage unavailable
    }
    setLoaded(true);
  }, []);

  // Pick up legs added elsewhere: ADD TO PARLAY on another page in this tab
  // (SLIP_CHANGE_EVENT) or any change made in another tab (storage event).
  // Without this an open slip would overwrite those legs on its next save.
  useEffect(() => {
    const reload = () => {
      try {
        setLegs(parseStoredSlip(localStorage.getItem(SLIP_STORAGE_KEY)));
      } catch {
        // storage unavailable
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === SLIP_STORAGE_KEY) reload();
    };
    window.addEventListener(SLIP_CHANGE_EVENT, reload);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SLIP_CHANGE_EVENT, reload);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const fetchOpenBets = useCallback(async () => {
    try {
      const r = await fetch("/api/bets?status=open&limit=200", { cache: "no-store" });
      if (!r.ok) return;
      const data = (await r.json()) as { bets?: BetView[] };
      setOpenBets(Array.isArray(data?.bets) ? data.bets : []);
    } catch {
      // the warning is a nicety; the slip works without it
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchOpenBets();
  }, [fetchOpenBets]);

  // Move focus after an add, remove or clear has rendered.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    let el: HTMLElement | null = null;
    if (target.kind === "fight") el = fightSelectRef.current;
    else if (target.kind === "remove") {
      el = document.querySelector<HTMLElement>(`[data-remove-leg="${CSS.escape(target.legId)}"]`);
    }
    (el ?? slipHeadingRef.current)?.focus();
  }, [legs]);

  // Persist legs
  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(SLIP_STORAGE_KEY, JSON.stringify(legs));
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

  // Live-poll fight results so legs grade automatically as results are recorded.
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
        if (!cancelled) {
          setResults(data);
          setResultsReady(true);
        }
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

  const graded = useMemo(
    () =>
      legs.map((leg) => {
        const result = resultsByFight.get(leg.fightId);
        return {
          leg,
          raw: gradeLeg(leg, result),
          grade: gradeLeg(leg, result, leg.manual),
        };
      }),
    [legs, resultsByFight]
  );

  const correlated = useMemo(() => correlatedFights(legs), [legs]);

  const combined = useMemo(
    () =>
      combine(
        graded.map(({ leg, grade }) => ({
          odds: leg.odds ?? null,
          modelProb: leg.confidence,
          grade,
        }))
      ),
    [graded]
  );

  // Live status for screen readers: an action from a handler ("Leg added.")
  // and parlay result changes, each followed by the slip as it now stands.
  const [announcement, setAnnouncement] = useState("");
  const pendingAnnounce = useRef<string | null>(null);
  const announcedStatus = useRef<string | null>(null);
  const resultsWereReady = useRef(false);
  const statusPhrase = legs.length > 0 ? slipStatusPhrase(combined) : null;
  const summary = slipSummary(legs.length, combined.decimal, settings.oddsFormat, correlated.size > 0);
  useEffect(() => {
    const action = pendingAnnounce.current;
    pendingAnnounce.current = null;
    // A result change counts only once the previous render had results, so
    // the grades the first poll brings in are not read out on load.
    const statusChanged = resultsWereReady.current && statusPhrase !== announcedStatus.current;
    announcedStatus.current = statusPhrase;
    resultsWereReady.current = resultsReady;
    if (!action && !(statusChanged && statusPhrase)) return;
    setAnnouncement(slipAnnouncement([action, statusPhrase, summary]));
  }, [legs, statusPhrase, summary, resultsReady]);

  const settled = graded.some((g) => g.grade !== "PENDING");
  const assessment =
    combined.decimal !== null && combined.probability !== null
      ? assess(combined.probability, combined.decimal, settings)
      : null;
  let noBet: string | null = null;
  if (legs.length > 0 && !settled) {
    if (correlated.size > 0) noBet = "CORRELATED LEGS";
    else if (combined.decimal === null) noBet = "NO PRICE";
    else if (combined.probability === null) noBet = "NO MODEL PROBABILITY";
    else if (assessment?.noBet) noBet = assessment.noBet;
  }

  // Same-fight legs move together, so the product of their probabilities
  // (and the EV and edge built on it) cannot be trusted.
  const unreliable = correlated.size > 0 && !settled;

  const slipKey = legs.map((l) => l.legId).join("|");
  const justLogged = logged !== null && logged.slipKey === slipKey && legs.length > 0 ? logged.bet : null;
  const duplicate = useMemo(
    () => findOpenDuplicate(legs, openBets, justLogged?.id ?? null),
    [legs, openBets, justLogged]
  );

  const stakeAmount = parseStake(stakeText);
  const stakeInvalid =
    stakeText.trim() !== "" && stakeAmount === null && (stakeChecked || !couldBecomeStake(stakeText));
  const payout = stakeAmount !== null && combined.decimal !== null ? stakeAmount * combined.decimal : null;
  const ev =
    stakeAmount !== null && combined.decimal !== null && combined.probability !== null
      ? stakeAmount * (combined.probability * combined.decimal - 1)
      : null;

  const selectedFight = useMemo(
    () => options.find((o) => o.fightId === selectedFightId) ?? null,
    [options, selectedFightId]
  );

  function addLeg() {
    setAddError(null);
    if (!selectedFight || !selectedMarketId) return;
    const market = selectedFight.markets.find((m) => m.id === selectedMarketId);
    if (!market) return;

    const candidate: SlipLeg = {
      legId: `${selectedFight.fightId}-${market.id}`,
      fightId: selectedFight.fightId,
      matchup: `${selectedFight.fighterAName} vs ${selectedFight.fighterBName}`,
      eventName: selectedFight.eventName,
      marketId: market.id,
      category: market.category,
      label: market.label,
      confidence: market.confidence,
      selection: market.selection,
      odds: market.price?.decimal ?? null,
    };

    const conflict = findConflicts(legs, candidate, selectedFight);
    if (conflict) {
      const other = legs.find((l) => l.legId === conflict.with);
      const n = legs.findIndex((l) => l.legId === conflict.with) + 1;
      const what = other ? `LEG ${String(n).padStart(2, "0")} (${other.label.toUpperCase()})` : "A LEG ON THE SLIP";
      setAddError(
        conflict.kind === "duplicate"
          ? `ALREADY ON THE SLIP AS ${what}.`
          : `BLOCKED: ${market.label.toUpperCase()} CANNOT WIN TOGETHER WITH ${what}.`
      );
      return;
    }

    pendingFocus.current = { kind: "fight" };
    pendingAnnounce.current = "Leg added.";
    setLegs((prev) => [...prev, candidate]);
    setSelectedMarketId(null);
  }

  function updateLeg(legId: string, patch: Partial<SlipLeg>) {
    const n = legs.findIndex((l) => l.legId === legId) + 1;
    if ("odds" in patch) {
      pendingAnnounce.current = patch.odds == null ? `Price cleared on leg ${n}.` : `Price changed on leg ${n}.`;
    } else if ("manual" in patch) {
      pendingAnnounce.current = patch.manual ? `Leg ${n} marked ${patch.manual}.` : `Leg ${n} unmarked.`;
    }
    setLegs((prev) => prev.map((l) => (l.legId === legId ? { ...l, ...patch } : l)));
  }

  function removeLeg(legId: string) {
    // Focus the next leg's remove button, else the slip heading.
    const i = legs.findIndex((l) => l.legId === legId);
    const next = i >= 0 ? legs[i + 1] : undefined;
    pendingFocus.current = next ? { kind: "remove", legId: next.legId } : { kind: "heading" };
    pendingAnnounce.current = "Leg removed.";
    setLegs((prev) => prev.filter((l) => l.legId !== legId));
  }

  function clearAll() {
    pendingFocus.current = { kind: "fight" };
    pendingAnnounce.current = "Slip cleared.";
    setLegs([]);
    setAddError(null);
    setLogged(null);
  }

  const p = combined.probability;
  const probColor =
    combined.status === "WON"
      ? "text-green-400"
      : combined.status === "LOST"
        ? "text-ufc-red"
        : p === null
          ? "text-ufc-gray-2"
          : p >= 0.5
            ? "text-ufc-teal"
            : p >= 0.25
              ? "text-ufc-gold"
              : "text-ufc-red";

  const legWord = (n: number) => `${n} LEG${n === 1 ? "" : "S"}`;
  const fmt = (d: number) => formatOdds(d, settings.oddsFormat);

  return (
    <div>
      <PageTitle title="Parlay builder" />
      <div role="status" aria-atomic="true" className="sr-only" data-testid="slip-status">
        {announcement}
      </div>
      <div className="border-b border-ufc-border pb-3.5 mb-6">
        <div className="text-label-sm font-mono text-ufc-gray-2">
          [ TOOL ]
        </div>
        <h1 className="font-display text-display-lg text-white mt-1">
          PARLAY BUILDER
        </h1>
      </div>

      {/* Combined probability and price */}
      <div className="border-2 border-white bg-ufc-dark mb-6 grid grid-cols-1 sm:grid-cols-[1.4fr_1fr]">
        <div className="p-6 border-b-2 sm:border-b-0 sm:border-r-2 border-ufc-border-soft min-w-0">
          <div className="text-label-sm font-mono text-ufc-gold">
            COMBINED PROBABILITY
          </div>
          {legs.length === 0 ? (
            // Same height as the figure (one 0.85em line), so adding the
            // first leg does not move the page.
            <div
              className="font-display text-[96px] sm:text-[120px] leading-[0.85] mt-1 h-[0.85em] flex items-center"
              data-testid="combined-probability"
              data-empty="true"
            >
              <span className="font-display text-display-md leading-none text-ufc-gray-1 tracking-wide">
                NO LEGS YET
              </span>
            </div>
          ) : (
            <div
              className={`font-display text-[96px] sm:text-[120px] leading-[0.85] tracking-tighter mt-1 tabular-nums ${probColor}`}
              data-testid="combined-probability"
            >
              {p === null ? "-" : formatProbability(p)}
              {p !== null && <span className="text-[56px]">%</span>}
            </div>
          )}
          <div className="text-label-sm font-mono text-ufc-gray-2 mt-1">
            {legs.length === 0
              ? "ADD LEGS TO BUILD YOUR PARLAY"
              : correlated.size > 0
                ? `${legWord(legs.length)} · SAME-FIGHT LEGS ARE CORRELATED`
                : `${legWord(legs.length)} · INDEPENDENT EVENTS`}
            {combined.voidLegs > 0 && ` · ${combined.voidLegs} VOID`}
          </div>
          {legs.length > 0 && combined.status !== "PENDING" && (
            <div className="text-label-sm font-mono mt-2" data-testid="parlay-status">
              {combined.status === "WON" && <span className="text-green-400">PARLAY HIT ✓</span>}
              {combined.status === "LOST" && <span className="text-ufc-red">PARLAY BUSTED ✗</span>}
              {combined.status === "VOID" && (
                <span className="text-ufc-gray-1">ALL LEGS VOID · STAKE RETURNED</span>
              )}
              {combined.status === "LIVE" && (
                <span className="text-ufc-gold">
                  LIVE · {combined.wonLegs}/{combined.activeLegs} HIT
                </span>
              )}
            </div>
          )}
        </div>
        <div className="bg-ufc-darker p-6 flex flex-col justify-center min-w-0">
          <div className="text-label-sm font-mono text-ufc-gray-2">
            COMBINED ODDS
          </div>
          {legs.length === 0 ? (
            <div
              className="font-display text-[64px] leading-[0.9] mt-1 h-[0.9em] flex items-center"
              data-testid="combined-odds"
              data-empty="true"
            >
              <span className="font-display text-display-sm leading-none text-ufc-gray-1 tracking-wide">NO PRICE YET</span>
            </div>
          ) : (
            <div
              className="font-display text-[64px] text-white leading-[0.9] mt-1 tracking-tighter tabular-nums"
              data-testid="combined-odds"
            >
              {combined.decimal !== null ? fmt(combined.decimal) : "-"}
            </div>
          )}
          <div className="text-label-sm font-mono text-ufc-gray-2 mt-2">
            {legs.length === 0
              ? "PRODUCT OF THE LEG PRICES"
              : combined.decimal === null && combined.activeLegs > 0
                ? "ADD A PRICE TO EVERY LEG"
                : "PRODUCT OF LEG PRICES · VOID LEGS EXCLUDED"}
          </div>
        </div>
      </div>

      {/* Stake, payout, EV, Kelly */}
      <section aria-labelledby={`${formId}-stake`} className="border border-ufc-border bg-ufc-dark mb-6 p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-3">
          <h2 id={`${formId}-stake`} className="text-label-sm font-mono text-ufc-gold font-normal">
            STAKE &amp; VALUE
          </h2>
          <span className="font-mono text-label-sm text-ufc-gray-2 flex flex-wrap items-center gap-x-2 min-w-0">
            <span>
              {kellyLabel(settings.kellyFraction)} KELLY · {formatPct(settings.maxStakePct)} CAP · BANKROLL{" "}
              {formatMoney(settings.bankroll)}
            </span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setEditingBankroll((v) => !v)}
              aria-expanded={editingBankroll}
              className="font-mono text-label-sm text-ufc-gold underline underline-offset-2 transition-colors duration-fast ease-mech hover:text-white"
            >
              {editingBankroll ? "CLOSE" : "EDIT"}
              <span className="sr-only"> bankroll settings</span>
            </button>
          </span>
        </div>

        {editingBankroll && (
          <BankrollSettings
            settings={settings}
            onSave={save}
            onReset={reset}
            onClose={() => setEditingBankroll(false)}
          />
        )}

        <dl className="grid grid-cols-2 lg:grid-cols-5 gap-x-4 gap-y-4">
          <div className="min-w-0">
            <dt>
              <label htmlFor={`${formId}-stake-input`} className="block font-mono text-label-sm text-ufc-gray-2">
                YOUR STAKE ($)
              </label>
            </dt>
            <dd className="mt-1">
              <input
                id={`${formId}-stake-input`}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={stakeText}
                onChange={(e) => {
                  setStakeText(e.target.value);
                  if (e.target.value.trim() === "" || parseStake(e.target.value) !== null) setStakeChecked(false);
                }}
                onBlur={() => setStakeChecked(true)}
                aria-invalid={stakeInvalid ? true : undefined}
                aria-describedby={stakeInvalid ? `${formId}-stake-err` : undefined}
                data-testid="stake-input"
                className="w-full min-w-0 bg-ufc-darker border border-ufc-gray-1 text-white font-mono text-body-sm px-3 py-2 focus:border-ufc-gold aria-[invalid=true]:border-ufc-red"
              />
              {stakeInvalid && (
                <p
                  id={`${formId}-stake-err`}
                  role="alert"
                  className="font-mono text-label-sm text-ufc-red mt-1 break-words"
                  data-testid="stake-error"
                >
                  USE A POSITIVE AMOUNT, E.G. 25.00
                </p>
              )}
            </dd>
          </div>
          <Metric label="PAYOUT" sub={payout !== null && stakeAmount !== null ? `PROFIT ${formatSignedMoney(payout - stakeAmount)}` : undefined}>
            <span data-testid="payout">{payout !== null ? formatMoney(payout) : "-"}</span>
          </Metric>
          <Metric
            label="EXPECTED VALUE"
            sub={ev === null ? undefined : unreliable ? UNRELIABLE : "MODEL PROBABILITY"}
            muted={unreliable && ev !== null}
          >
            <span
              data-testid="ev"
              data-unreliable={unreliable && ev !== null ? "true" : undefined}
              className={
                ev === null || unreliable
                  ? undefined
                  : ev > 0
                    ? "text-ufc-teal"
                    : ev < 0
                      ? "text-ufc-red"
                      : undefined
              }
            >
              {ev !== null ? formatSignedMoney(ev) : "-"}
            </span>
          </Metric>
          <Metric
            label="EDGE VS IMPLIED"
            sub={
              assessment && combined.decimal !== null
                ? unreliable
                  ? UNRELIABLE
                  : `IMPLIED ${formatPct(1 / combined.decimal)} · VIG IN`
                : undefined
            }
            muted={unreliable && assessment !== null && assessment.edge !== null}
          >
            <span
              data-testid="edge"
              data-unreliable={unreliable && assessment?.edge != null ? "true" : undefined}
              className={assessment && assessment.edge !== null && !unreliable ? edgeTone(assessment.edge) : undefined}
            >
              {assessment && assessment.edge !== null ? `${formatEdgePoints(assessment.edge)} PTS` : "-"}
            </span>
          </Metric>
          <Metric
            label="KELLY STAKE"
            sub={
              !noBet && !settled && assessment && assessment.stake > 0
                ? `${formatPct(assessment.stake / settings.bankroll, 2)} OF BANKROLL`
                : undefined
            }
          >
            <span data-testid="kelly-stake">
              <KellyValue
                empty={legs.length === 0}
                settled={settled}
                noBet={noBet}
                stake={assessment?.stake ?? 0}
                onUse={(s) => setStakeText(String(s))}
              />
            </span>
          </Metric>
        </dl>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-4">
          <button
            type="button"
            onClick={() => setLogging(true)}
            disabled={legs.length === 0}
            aria-describedby={duplicate ? `${formId}-duplicate` : undefined}
            className={LOG_BET_BUTTON}
            data-testid="log-parlay"
          >
            {legs.length > 1 ? "LOG PARLAY" : "LOG BET"}
            <span className="sr-only"> to the ledger</span>
          </button>
          <span className="font-mono text-label-sm text-ufc-gray-2">
            {legs.length === 0 ? "ADD LEGS TO LOG THE SLIP" : "SAVES THE SLIP WITH EACH LEG'S PRICE TO YOUR LEDGER"}
          </span>
        </div>
        {duplicate && (
          <p
            id={`${formId}-duplicate`}
            className="font-mono text-label-sm text-ufc-gold mt-3 break-words"
            data-testid="duplicate-warning"
          >
            THIS SLIP IS ALREADY OPEN IN YOUR LEDGER ({formatMoney(duplicate.stake)} AT {fmt(duplicate.odds)}). LOGGING
            IT AGAIN ADDS A SECOND BET.{" "}
            <Link href="/ledger" className="underline underline-offset-2 hover:text-white">
              VIEW LEDGER
            </Link>
          </p>
        )}
        <div role="status" className="mt-3" data-testid="log-status">
          {justLogged && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border border-ufc-green/60 px-3 py-2">
              <span className="font-mono text-label-sm text-ufc-green">
                LOGGED: {formatMoney(justLogged.stake)} AT {fmt(justLogged.odds)} IS OPEN IN YOUR LEDGER.
              </span>
              <Link
                href="/ledger"
                className="font-mono text-label-sm text-ufc-gold underline underline-offset-2 hover:text-white"
              >
                VIEW LEDGER
              </Link>
              <button
                type="button"
                onClick={clearAll}
                className="border border-ufc-border text-ufc-gray-1 font-mono text-label-sm px-3 py-1.5 transition-colors duration-fast ease-mech hover:text-white hover:border-white"
                data-testid="clear-slip"
              >
                CLEAR SLIP
              </button>
            </div>
          )}
        </div>
        {logging && legs.length > 0 && (
          <LogBetDialog
            legs={legs.map(
              (leg): LogBetLeg => ({
                fightId: leg.fightId,
                selection: leg.selection,
                market: legMarket(leg),
                label: leg.label,
                matchup: leg.matchup,
                odds: leg.odds ?? null,
              })
            )}
            defaultStake={stakeAmount}
            {...slipLogModel(combined, correlated.size)}
            onClose={() => setLogging(false)}
            onLogged={(bet) => {
              setLogged({ bet, slipKey });
              fetchOpenBets();
            }}
          />
        )}

        {correlated.size > 0 && (
          <p className="font-mono text-label-sm text-ufc-gold mt-4">
            SAME-FIGHT LEGS MOVE TOGETHER, SO THE PRODUCT OF THEIR PROBABILITIES IS WRONG: THE COMBINED PROBABILITY,
            EV AND EDGE ARE UNRELIABLE, AND KELLY IS OFF FOR THIS SLIP.
          </p>
        )}
        <p className="font-mono text-label-sm text-ufc-gray-2 mt-3">
          EV AND KELLY USE THE MODEL PROBABILITY OF EACH LEG WHERE THERE IS ONE (AI WIN PROBABILITY OR CLAUDE
          CONFIDENCE), ELSE THE IMPLIED PROBABILITY OF ITS PRICE ({combined.modelLegs}/{combined.activeLegs} LEGS
          MODELLED). LEGS ARE MULTIPLIED AS INDEPENDENT. EDGE IS THAT PROBABILITY MINUS THE IMPLIED PROBABILITY OF THE
          COMBINED PRICE, VIG NOT REMOVED. NO BET WHEN THE EDGE IS NOT POSITIVE. NOT FINANCIAL ADVICE.
        </p>
      </section>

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
          <>
            <div className="grid grid-cols-1 sm:grid-cols-[1.5fr_1.5fr_auto] sm:items-end gap-2.5">
              <div className="min-w-0 flex flex-col">
                <label htmlFor={`${formId}-fight`} className={SELECT_LABEL}>
                  Fight
                </label>
                <select
                  ref={fightSelectRef}
                  id={`${formId}-fight`}
                  value={selectedFightId ?? ""}
                  onChange={(e) => {
                    setSelectedFightId(e.target.value ? Number(e.target.value) : null);
                    setSelectedMarketId(null);
                    setAddError(null);
                  }}
                  className="min-w-0 bg-ufc-darker border border-ufc-gray-1 text-white font-mono text-body-sm px-3 py-2.5 focus:border-ufc-red"
                >
                  <option value="">SELECT FIGHT...</option>
                  {options.map((o) => (
                    <option key={o.fightId} value={o.fightId}>
                      {o.eventName.toUpperCase()} · {o.fighterAName.toUpperCase()} VS {o.fighterBName.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0 flex flex-col">
                <label htmlFor={`${formId}-market`} className={SELECT_LABEL}>
                  Market
                </label>
                <select
                  id={`${formId}-market`}
                  value={selectedMarketId ?? ""}
                  onChange={(e) => {
                    setSelectedMarketId(e.target.value || null);
                    setAddError(null);
                  }}
                  disabled={!selectedFight}
                  className="min-w-0 bg-ufc-darker border border-ufc-gray-1 text-white font-mono text-body-sm px-3 py-2.5 focus:border-ufc-red disabled:opacity-50"
                >
                  <option value="">
                    {selectedFight ? "SELECT MARKET..." : "PICK FIGHT FIRST"}
                  </option>
                  {selectedFight?.markets.map((m) => (
                    <option key={m.id} value={m.id}>
                      [{m.category}] {m.label.toUpperCase()} · {Math.round(m.confidence * 100)}%
                      {m.price ? ` · ${fmt(m.price.decimal)}` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={addLeg}
                disabled={!selectedFight || !selectedMarketId}
                aria-describedby={addError ? `${formId}-add-error` : undefined}
                className="bg-ufc-red-deep text-white px-5 py-2.5 font-mono text-label-md font-bold disabled:opacity-50 hover:bg-red-800 transition-colors"
              >
                ADD →
              </button>
            </div>
            {addError && (
              <p
                id={`${formId}-add-error`}
                role="alert"
                className="font-mono text-label-sm text-ufc-red mt-3 break-words"
                data-testid="add-error"
              >
                {addError}
              </p>
            )}
          </>
        )}
      </div>

      {/* Legs list */}
      <div className="flex justify-between items-center mb-3">
        <h2
          ref={slipHeadingRef}
          tabIndex={-1}
          className="text-label-sm font-mono text-ufc-gray-2 font-normal"
          data-testid="slip-heading"
        >
          {legWord(legs.length)} ON SLIP
        </h2>
        {legs.length > 0 && (
          <button
            type="button"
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
        <ol>
          {graded.map(({ leg, raw, grade }, i) => {
            const badge = GRADE_BADGE[grade];
            const sameFight = correlated.has(leg.fightId);
            return (
              <li
                key={leg.legId}
                data-testid="leg"
                data-grade={grade}
                className={`border bg-ufc-dark mb-1.5 px-4 sm:px-5 py-4 grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 sm:gap-x-5 gap-y-3 transition-colors ${GRADE_BORDER_CLASS[grade]}`}
              >
                <span className="text-label-sm font-mono text-ufc-gray-2 pt-1">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div className="min-w-0">
                  <div
                    className={`font-display text-display-sm leading-none tracking-wide break-words transition-colors ${GRADE_TEXT_CLASS[grade]}`}
                  >
                    {leg.label.toUpperCase()}
                  </div>
                  <div className="text-label-sm font-mono text-ufc-gray-2 mt-1 break-words">
                    [{leg.category || "BET"}] · {leg.matchup.toUpperCase()}
                    {leg.eventName ? ` · ${leg.eventName.toUpperCase()}` : ""}
                    {sameFight && <span className="text-ufc-gold"> · SAME FIGHT</span>}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => removeLeg(leg.legId)}
                  data-remove-leg={leg.legId}
                  className="text-ufc-gray-2 hover:text-ufc-red font-display text-display-sm leading-none transition-colors"
                  title="Remove leg"
                >
                  ✗<span className="sr-only">Remove leg {i + 1}: {leg.label}</span>
                </button>

                <div className="col-start-2 col-span-2 flex flex-wrap items-end gap-x-4 gap-y-2">
                  <span
                    className={`text-label-sm font-mono font-bold px-2 py-[3px] ${badge.cls}`}
                    data-testid="leg-grade"
                  >
                    {grade === "MANUAL" ? "FINAL · GRADE IT" : badge.label}
                  </span>
                  <LegPriceInput
                    key={`${leg.legId}-${settings.oddsFormat}`}
                    value={leg.odds}
                    format={settings.oddsFormat}
                    subject={leg.label}
                    onChange={(odds) => updateLeg(leg.legId, { odds })}
                  />
                  <span className="font-mono text-label-sm text-ufc-gray-2">
                    MODEL{" "}
                    <span className="font-display text-2xl leading-none text-ufc-teal tabular-nums">
                      {leg.confidence !== null ? `${Math.round(leg.confidence * 100)}%` : "-"}
                    </span>
                  </span>
                  {raw === "MANUAL" && (
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-label-sm text-ufc-gray-2">
                        {leg.manual ? "MARKED BY YOU" : "CAN'T AUTO-GRADE:"}
                      </span>
                      {(["won", "lost"] as const).map((v) => (
                        <button
                          key={v}
                          type="button"
                          aria-pressed={leg.manual === v}
                          onClick={() => updateLeg(leg.legId, { manual: leg.manual === v ? null : v })}
                          className={`border font-mono text-label-sm px-3 py-1.5 transition-colors ${
                            leg.manual === v
                              ? v === "won"
                                ? "border-green-500 bg-green-500 text-black"
                                : "border-ufc-red-deep bg-ufc-red-deep text-white"
                              : "border-ufc-border text-ufc-gray-1 hover:text-white hover:border-white"
                          }`}
                        >
                          {v.toUpperCase()}
                          <span className="sr-only"> for leg {i + 1}</span>
                        </button>
                      ))}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/** Percentage digits for the hero: 1 decimal, 2 below 1%, "<0.01" below that. */
function formatProbability(p: number): string {
  const pct = p * 100;
  if (pct >= 1) return pct.toFixed(1);
  if (pct >= 0.01) return pct.toFixed(2);
  return "<0.01";
}

function parseStake(text: string): number | null {
  const s = text.trim().replace(/[$,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 && n <= 10_000_000 ? n : null;
}

/** True while the text could still become a valid stake by typing more ("25."). */
function couldBecomeStake(text: string): boolean {
  return /^\d*(\.\d{0,2})?$/.test(text.trim().replace(/[$,]/g, ""));
}

const UNRELIABLE = "UNRELIABLE (CORRELATED LEGS)";

/** One figure of the stake panel; `muted` greys it out (a figure not to trust). */
function Metric({
  label,
  sub,
  muted = false,
  children,
}: {
  label: string;
  sub?: string;
  muted?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="font-mono text-label-sm text-ufc-gray-2">{label}</dt>
      <dd
        className={`font-mono text-mono-data tabular-nums mt-1 break-words ${
          muted ? "text-ufc-gray-2" : "text-white"
        }`}
      >
        {children}
      </dd>
      {sub && (
        <dd className={`font-mono text-label-sm mt-0.5 break-words ${muted ? "text-ufc-gold" : "text-ufc-gray-2"}`}>
          {sub}
        </dd>
      )}
    </div>
  );
}

function KellyValue({
  empty,
  settled,
  noBet,
  stake,
  onUse,
}: {
  empty: boolean;
  settled: boolean;
  noBet: string | null;
  stake: number;
  onUse: (stake: number) => void;
}) {
  if (empty) return <span className="text-ufc-gray-2">-</span>;
  if (settled) return <span className="text-ufc-gray-2">SETTLED</span>;
  if (noBet) {
    return (
      <span>
        <span className="text-ufc-red font-bold">NO BET</span>
        <span className="block font-mono text-label-sm text-ufc-gray-2 mt-1">{noBet}</span>
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span className="text-ufc-teal font-bold">{formatMoney(stake)}</span>
      <button
        type="button"
        onClick={() => onUse(stake)}
        className="font-mono text-label-sm text-ufc-gold underline underline-offset-2 hover:text-white"
      >
        USE
        <span className="sr-only"> Kelly stake</span>
      </button>
    </span>
  );
}

/**
 * Per-leg price: shows the stored price in the user's odds format and
 * commits on blur or Enter. Blank clears it; invalid text keeps the old
 * price and shows a hint.
 */
function LegPriceInput({
  value,
  format,
  subject,
  onChange,
}: {
  value: number | null | undefined;
  format: OddsFormat;
  subject: string;
  onChange: (odds: number | null) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  // Set when a commit (blur or Enter) finds the text invalid; the error then
  // shows until the text parses, and never while a first attempt is typed.
  const [attempted, setAttempted] = useState(false);
  const shown = value != null ? formatOdds(value, format) : "";
  const text = draft ?? shown;
  const invalid = attempted && draft !== null && draft.trim() !== "" && !parseOddsInput(draft);

  function commit() {
    if (draft === null) return;
    if (draft.trim() === "") {
      onChange(null);
      setDraft(null);
      setAttempted(false);
      return;
    }
    const parsed = parseOddsInput(draft);
    if (parsed) {
      onChange(parsed.decimal);
      setDraft(null);
      setAttempted(false);
    } else {
      setAttempted(true);
    }
  }

  return (
    <span className="inline-flex flex-col min-w-0">
      <label htmlFor={id} className="font-mono text-label-sm text-ufc-gray-2">
        PRICE<span className="sr-only"> for {subject}</span>
      </label>
      <input
        id={id}
        type="text"
        autoComplete="off"
        spellCheck={false}
        value={text}
        placeholder="+150 / 2.50"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setDraft(null);
            setAttempted(false);
          }
        }}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={invalid ? `${id}-err` : undefined}
        data-testid="leg-price"
        className="w-[7.5rem] bg-ufc-darker border border-ufc-gray-1 text-white font-mono text-body-sm px-2 py-1.5 placeholder:text-ufc-gray-2 focus:border-ufc-gold aria-[invalid=true]:border-ufc-red"
      />
      {invalid && (
        <span id={`${id}-err`} role="alert" className="font-mono text-label-sm text-ufc-red mt-0.5">
          USE +150, -200 OR 2.50
        </span>
      )}
    </span>
  );
}
