/**
 * Pure bet ledger maths shared by the /api/bets routes and the /ledger page:
 * settling a bet from its legs, closing line value, the summary tiles and
 * the bankroll curve. No database access here (see betLedger.ts).
 *
 * Settlement (per bet, from its legs):
 *
 * - LOST as soon as any leg lost; payout 0.
 * - VOID when every leg is void (a No Contest, a Draw on a moneyline);
 *   payout is the stake.
 * - WON when every leg that is not void won; payout is the stake times the
 *   product of the prices of the legs that are not void (a void leg counts
 *   as 1.00, as books settle it).
 * - Otherwise OPEN (a leg still waits for a result, or a leg is MANUAL: the
 *   fight has a result the grader cannot read and the user marks it).
 *
 * Closing line value (CLV) of a leg is `taken / closing - 1`, where taken is
 * the decimal price the bet was logged at and closing the last market price
 * recorded for the same selection before the event start (22:00 UTC on the
 * event date, EVENT_START_OFFSET in eventDates.ts). Market prices only:
 * hand-entered prices (odds_snapshots.source = 'manual') never count as the
 * close, since a price you typed is not the market. Positive CLV means the
 * bet beat the closing line. A parlay's CLV compares the product of the
 * taken prices with the product of the closing prices of its legs that are
 * not void, when every such leg has a closing price.
 */

import type { LegGrade } from "./parlay";

export type BetKind = "single" | "parlay";
export type BetStatus = "open" | "won" | "lost" | "void";
export type LegStatus = BetStatus | "manual";
export type BetMarket = "moneyline" | "method" | "rounds" | "other";

export const BET_KINDS: readonly BetKind[] = ["single", "parlay"];
export const BET_STATUSES: readonly BetStatus[] = ["open", "won", "lost", "void"];
export const LEG_STATUSES: readonly LegStatus[] = ["open", "won", "lost", "void", "manual"];
export const BET_MARKETS: readonly BetMarket[] = ["moneyline", "method", "rounds", "other"];

/** Most legs one bet may carry. */
export const MAX_LEGS = 12;
/** Largest stake the API accepts (matches the bankroll limit). */
export const MAX_STAKE = 10_000_000;

/** Rounds money to cents. */
export function cents(x: number): number {
  return Math.round(x * 100) / 100;
}

/**
 * New stored status of a leg from the grader's verdict. A MANUAL verdict
 * keeps a grade the user already gave (won, lost or void); PENDING means the
 * fight has no result yet.
 */
export function legStatusFromGrade(grade: LegGrade, stored: LegStatus): LegStatus {
  switch (grade) {
    case "PENDING":
      return "open";
    case "WON":
      return "won";
    case "LOST":
      return "lost";
    case "VOID":
      return "void";
    case "MANUAL":
      return stored === "won" || stored === "lost" || stored === "void" ? stored : "manual";
  }
}

export interface SettleLeg {
  status: LegStatus;
  /** Decimal price the leg was taken at. */
  odds: number;
}

export interface Settlement {
  status: BetStatus;
  /** Amount returned, stake included; null while open. */
  payout: number | null;
}

/** Product of the prices of the legs that are not void (1 when all are void). */
export function activeOdds(legs: readonly SettleLeg[]): number {
  return legs.filter((l) => l.status !== "void").reduce((p, l) => p * l.odds, 1);
}

/** Settles a bet from its legs (rules at the top of this file). */
export function settle(stake: number, legs: readonly SettleLeg[]): Settlement {
  if (legs.length === 0) return { status: "open", payout: null };
  if (legs.some((l) => l.status === "lost")) return { status: "lost", payout: 0 };
  const active = legs.filter((l) => l.status !== "void");
  if (active.length === 0) return { status: "void", payout: cents(stake) };
  if (active.every((l) => l.status === "won")) return { status: "won", payout: cents(stake * activeOdds(legs)) };
  return { status: "open", payout: null };
}

/**
 * Payout for a bet the user settles by hand: the stake times the price of
 * the legs that are not void when won, the stake when void, 0 when lost,
 * null when reopened.
 */
export function manualPayout(status: BetStatus, stake: number, legs: readonly SettleLeg[]): number | null {
  if (status === "open") return null;
  if (status === "lost") return 0;
  if (status === "void") return cents(stake);
  return cents(stake * activeOdds(legs));
}

/** CLV as a fraction: 0.05 means the price taken was 5% above the close. */
export function clv(taken: number, closing: number | null | undefined): number | null {
  if (typeof closing !== "number" || !Number.isFinite(closing) || closing <= 1) return null;
  if (!Number.isFinite(taken) || taken <= 1) return null;
  return taken / closing - 1;
}

export interface ClvLeg {
  status: LegStatus;
  odds: number;
  closingOdds: number | null;
}

/**
 * CLV of a whole bet: the single leg's CLV, or for a parlay the product of
 * the taken prices over the product of the closing prices (legs that are
 * not void). Null when any such leg has no closing price, or all are void.
 */
export function betClv(legs: readonly ClvLeg[]): number | null {
  const active = legs.filter((l) => l.status !== "void");
  if (active.length === 0) return null;
  let taken = 1;
  let closing = 1;
  for (const l of active) {
    if (l.closingOdds === null) return null;
    taken *= l.odds;
    closing *= l.closingOdds;
  }
  return clv(taken, closing);
}

/* ---------- API shapes ---------- */

export interface BetLegView {
  id: number;
  fightId: number;
  eventId: number | null;
  eventName: string | null;
  /** YYYY-MM-DD, or null when the fight's event has no date. */
  eventDate: string | null;
  matchup: string | null;
  market: BetMarket;
  selection: string;
  label: string;
  /** Decimal price taken. */
  odds: number;
  status: LegStatus;
  /** Last price for the selection before the event start, or null. */
  closingOdds: number | null;
  /** True once the event has started, so the closing price can no longer move. */
  closingFinal: boolean;
  /** taken / closing - 1, or null without a closing price. */
  clv: number | null;
}

export interface BetView {
  id: number;
  /** ISO 8601 UTC. */
  placedAt: string;
  kind: BetKind;
  stake: number;
  /** Combined decimal price (product of the leg prices). */
  odds: number;
  modelProbability: number | null;
  status: BetStatus;
  /** ISO 8601 UTC, or null while open. */
  settledAt: string | null;
  /** Amount returned, stake included; null while open. */
  payout: number | null;
  /** payout - stake once settled, else null. */
  profit: number | null;
  note: string | null;
  book: string | null;
  /** Bet CLV (see betClv), or null; always null for a void bet (its card reads N/A · VOID). */
  clv: number | null;
  /** True when every leg's closing price is final. */
  clvFinal: boolean;
  legs: BetLegView[];
}

export interface BetsSummary {
  /** Every bet in the ledger. */
  bets: number;
  open: number;
  won: number;
  lost: number;
  void: number;
  /** Total stake of every bet, open ones included. */
  staked: number;
  /** Stake currently riding on open bets. */
  openStake: number;
  /** Sum of payout - stake over settled bets. */
  profit: number;
  /** profit / stake of won and lost bets (voids returned the stake), or null. */
  roi: number | null;
  /** won / (won + lost), or null before any is graded. */
  winRate: number | null;
  /** Mean bet CLV over bets whose closing line is final (void bets excluded), or null. */
  avgClv: number | null;
  /** Bets counted in avgClv. */
  clvBets: number;
}

export interface BankrollPoint {
  betId: number;
  /** ISO 8601 UTC. */
  settledAt: string;
  status: BetStatus;
  /** payout - stake of this bet. */
  profit: number;
  /** Running total of profit after this bet. */
  cumulative: number;
}

export interface BetsResponse {
  bets: BetView[];
  /** Bets matching the status filter (before limit and offset). */
  total: number;
  limit: number;
  offset: number;
  /** Over the whole ledger, whatever the filter. */
  summary: BetsSummary;
  /** Settled bets in settlement order, whatever the filter. */
  curve: BankrollPoint[];
}

/** Summary tiles over a ledger (bets in any order). */
export function summarize(bets: readonly BetView[]): BetsSummary {
  const count = (s: BetStatus) => bets.filter((b) => b.status === s).length;
  const settled = bets.filter((b) => b.status !== "open");
  const graded = settled.filter((b) => b.status !== "void");
  const profit = cents(settled.reduce((s, b) => s + (b.payout ?? 0) - b.stake, 0));
  const gradedStake = graded.reduce((s, b) => s + b.stake, 0);
  const won = count("won");
  const lost = count("lost");
  // A void bet returned the stake: its CLV (N/A · VOID on its card) does not count.
  const clvs = bets
    .filter((b) => b.status !== "void" && b.clvFinal && b.clv !== null)
    .map((b) => b.clv as number);
  return {
    bets: bets.length,
    open: count("open"),
    won,
    lost,
    void: count("void"),
    staked: cents(bets.reduce((s, b) => s + b.stake, 0)),
    openStake: cents(bets.filter((b) => b.status === "open").reduce((s, b) => s + b.stake, 0)),
    profit,
    roi: gradedStake > 0 ? profit / gradedStake : null,
    winRate: won + lost > 0 ? won / (won + lost) : null,
    avgClv: clvs.length ? clvs.reduce((s, x) => s + x, 0) / clvs.length : null,
    clvBets: clvs.length,
  };
}

/** Settled bets ordered by settlement time (then id) with the running profit. */
export function bankrollCurve(bets: readonly BetView[]): BankrollPoint[] {
  const settled = bets
    .filter((b) => b.status !== "open" && b.settledAt !== null)
    .sort((a, b) => (a.settledAt as string).localeCompare(b.settledAt as string) || a.id - b.id);
  let running = 0;
  return settled.map((b) => {
    const profit = cents((b.payout ?? 0) - b.stake);
    running = cents(running + profit);
    return { betId: b.id, settledAt: b.settledAt as string, status: b.status, profit, cumulative: running };
  });
}

/** SQLite datetime text ("YYYY-MM-DD HH:MM:SS", UTC) to ISO 8601 with Z. */
export function sqliteToIso(text: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?Z?$/.exec(text);
  return m ? `${m[1]}T${m[2]}${m[3] ?? ""}Z` : text;
}

/** Market of a selection key: moneyline for `ml:<id>`, else the given one or "other". */
export function marketFor(selection: string, market?: string | null): BetMarket {
  if (selection.startsWith("ml:")) return "moneyline";
  return (BET_MARKETS as readonly string[]).includes(market ?? "") ? (market as BetMarket) : "other";
}
