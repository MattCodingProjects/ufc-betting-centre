/**
 * Pure odds maths shared by the odds API and the fight page value panel.
 *
 * Prices are decimal odds internally (2.50 means a $1 stake returns $2.50).
 * Probabilities are fractions in [0, 1]. Edges are fractions too; the UI
 * shows them as percentage points.
 */

import { formatAge as formatElapsed } from "./freshness";

/** Smallest and largest decimal price the app accepts (matches odds_snapshots CHECK). */
export const MIN_DECIMAL = 1.01;
export const MAX_DECIMAL = 1001;

export const DEFAULT_KELLY_FRACTION = 0.25;
export const DEFAULT_MAX_STAKE_PCT = 0.05;

export type OddsFormat = "american" | "decimal";

/**
 * American to decimal. +150 is 2.50, -200 is 1.50. Values strictly between
 * -100 and +100 are not American odds and yield NaN.
 */
export function americanToDecimal(american: number): number {
  if (!Number.isFinite(american)) return NaN;
  if (american >= 100) return 1 + american / 100;
  if (american <= -100) return 1 + 100 / -american;
  return NaN;
}

/** Decimal to American, rounded to a whole number. 2.50 is +150, 1.50 is -200. */
export function decimalToAmerican(decimal: number): number {
  if (!Number.isFinite(decimal) || decimal <= 1) return NaN;
  if (decimal >= 2) return Math.round((decimal - 1) * 100);
  return Math.round(-100 / (decimal - 1));
}

export interface ParsedOdds {
  decimal: number;
  format: OddsFormat;
}

const AMERICAN_RE = /^[+-]\d+(\.\d+)?$/;
const UNSIGNED_INT_RE = /^\d+$/;
const DECIMAL_RE = /^\d+(\.\d+)?$/;

/**
 * Parses a price typed by the user.
 *
 * - Signed numbers are American: "+150", "-200".
 * - "EVEN", "EV" and "EVS" are evens (2.00).
 * - An unsigned whole number of 100 or more is read as American ("150" is
 *   +150), since nobody quotes decimal 150.
 * - Anything else numeric is decimal: "2.5", "1.91", "3".
 *
 * Returns null when the text is not a price or the price is outside
 * 1.01 to 1001 decimal. The decimal value is rounded to 4 places.
 */
export function parseOddsInput(text: string): ParsedOdds | null {
  if (typeof text !== "string") return null;
  const s = text.trim().replace(/\s+/g, "").toUpperCase();
  if (s === "") return null;

  let decimal: number;
  let format: OddsFormat;
  if (s === "EVEN" || s === "EV" || s === "EVS") {
    decimal = 2;
    format = "american";
  } else if (AMERICAN_RE.test(s) || (UNSIGNED_INT_RE.test(s) && Number(s) >= 100)) {
    decimal = americanToDecimal(Number(s));
    format = "american";
  } else if (DECIMAL_RE.test(s)) {
    decimal = Number(s);
    format = "decimal";
  } else {
    return null;
  }

  if (!Number.isFinite(decimal)) return null;
  decimal = Math.round(decimal * 10000) / 10000;
  if (decimal < MIN_DECIMAL || decimal > MAX_DECIMAL) return null;
  return { decimal, format };
}

/** Formats a decimal price in the chosen format: "+150", "-200", "2.50". */
export function formatOdds(decimal: number, format: OddsFormat): string {
  if (!Number.isFinite(decimal)) return "N/A";
  if (format === "decimal") return decimal.toFixed(2);
  const a = decimalToAmerican(decimal);
  if (!Number.isFinite(a)) return "N/A";
  return a > 0 ? `+${a}` : `${a}`;
}

/** Probability implied by a decimal price, vig included. */
export function impliedProb(decimal: number): number {
  return 1 / decimal;
}

/**
 * Proportional de-vig of a two-way market: fair probability of side A
 * given decimal prices for A and B. devig2(1.91, 1.91) is 0.5.
 */
export function devig2(decimalA: number, decimalB: number): number {
  const a = impliedProb(decimalA);
  const b = impliedProb(decimalB);
  return a / (a + b);
}

/** Book margin of a two-way market: 0.045 means a 4.5% overround. */
export function overround2(decimalA: number, decimalB: number): number {
  return impliedProb(decimalA) + impliedProb(decimalB) - 1;
}

/** Model probability minus the market's fair probability. */
export function edge(pModel: number, pFair: number): number {
  return pModel - pFair;
}

/** Expected profit per unit staked at decimal price d. */
export function ev(pModel: number, decimal: number): number {
  return pModel * decimal - 1;
}

/** Full Kelly fraction of bankroll, never negative. kelly(0.6, 2.0) is 0.2. */
export function kelly(p: number, decimal: number): number {
  if (!Number.isFinite(p) || !Number.isFinite(decimal) || decimal <= 1) return 0;
  return Math.max(0, (p * decimal - 1) / (decimal - 1));
}

/**
 * Stake in currency: bankroll times the fractional Kelly, capped at `cap`
 * of bankroll, rounded down to cents. Invalid inputs give 0.
 */
export function stake(
  bankroll: number,
  k: number,
  fraction: number = DEFAULT_KELLY_FRACTION,
  cap: number = DEFAULT_MAX_STAKE_PCT
): number {
  if (![bankroll, k, fraction, cap].every(Number.isFinite)) return 0;
  if (bankroll <= 0 || k <= 0 || fraction <= 0 || cap <= 0) return 0;
  const pct = Math.min(k * fraction, cap);
  return Math.floor(bankroll * pct * 100) / 100;
}

/**
 * Selection key for a free-text pick: lowercase, collapse whitespace runs to
 * one space, trim, strip trailing ASCII '.' and '!', trim again, prefix
 * 'bet:'. Must match scraper/demo_extras/odds.py normalize_selection; the
 * shared vectors live in scraper/tests/fixtures/selection_normalization.json.
 */
export function normalizeSelection(text: string): string {
  const s = text.toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!]+$/, "").trim();
  return "bet:" + s;
}

export interface BetSizing {
  bankroll: number;
  kellyFraction: number;
  maxStakePct: number;
}

/**
 * A recorded price with where and when it was taken. OddsPoint (GET
 * /api/odds) has this shape, so a line's `current` point can be passed as is.
 */
export interface PriceQuote {
  /** Decimal price. */
  odds: number;
  source: string;
  book: string | null;
  /** ISO 8601 UTC, or SQLite datetime text ("YYYY-MM-DD HH:MM:SS", UTC). */
  capturedAt: string;
}

/**
 * Longest gap between the capture times of the two sides of a moneyline for
 * their prices to be de-vigged together: one hour. A scraper run records
 * both sides at the same moment; prices further apart are not one market.
 */
export const DEVIG_MAX_GAP_MS = 60 * 60 * 1000;

/**
 * Why the market probability of a side is its raw implied probability (vig
 * included) rather than a de-vigged fair probability:
 *
 * - ONE SIDE PRICED: the other side has no price.
 * - DIFFERENT SOURCES: the two prices come from different sources or books
 *   (a price you typed is never de-vigged against a scraped one).
 * - PRICES TOO FAR APART: captured more than DEVIG_MAX_GAP_MS apart.
 * - PRICES SUM UNDER 100%: no margin to remove, so not one coherent market.
 * - VIG EXCEEDS MODEL EDGE: the model beats the de-vigged price but not the
 *   price itself (EV is not positive), so the edge is shown against the
 *   price with vig and is not positive.
 */
export type VigNote =
  | "ONE SIDE PRICED"
  | "DIFFERENT SOURCES"
  | "PRICES TOO FAR APART"
  | "PRICES SUM UNDER 100%"
  | "VIG EXCEEDS MODEL EDGE";

/** Epoch ms of an ISO 8601 or SQLite UTC datetime text, NaN when unreadable. */
export function capturedAtMs(text: string): number {
  if (typeof text !== "string") return NaN;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/.exec(text.trim());
  if (!m) return NaN;
  return Date.parse(`${m[1]}T${m[2]}${m[3] ?? "Z"}`);
}

function sameBook(a: string | null, b: string | null): boolean {
  const norm = (x: string | null) => (x ?? "").trim().toLowerCase();
  return norm(a) === norm(b);
}

/**
 * Null when two moneyline prices can be de-vigged together, else the reason
 * they cannot: both from the same source and book, captured within
 * DEVIG_MAX_GAP_MS of each other, with a margin of zero or more.
 */
export function devigBlocker(side: PriceQuote, opposing: PriceQuote | null | undefined): VigNote | null {
  if (!opposing || !Number.isFinite(opposing.odds) || opposing.odds <= 1) return "ONE SIDE PRICED";
  if (side.source !== opposing.source || !sameBook(side.book, opposing.book)) return "DIFFERENT SOURCES";
  const gap = Math.abs(capturedAtMs(side.capturedAt) - capturedAtMs(opposing.capturedAt));
  if (!(gap <= DEVIG_MAX_GAP_MS)) return "PRICES TOO FAR APART";
  if (overround2(side.odds, opposing.odds) < 0) return "PRICES SUM UNDER 100%";
  return null;
}

export type NoBetReason = "NO MODEL PROBABILITY" | "NO PRICE" | "NO EDGE" | "NEGATIVE EV" | "STAKE TOO SMALL";

export interface Assessment {
  /** Market probability the edge is measured against. */
  pMarket: number;
  /** True when pMarket is de-vigged from both sides, false when it is the raw implied probability. */
  devigged: boolean;
  /**
   * Why the vig was not removed, when an opposing side was considered;
   * null when de-vigged or when the market has one side (a prop).
   */
  vigNote: VigNote | null;
  /** Model minus market probability. Never positive when EV is not positive. */
  edge: number | null;
  ev: number | null;
  kellyFull: number;
  stake: number;
  noBet: NoBetReason | null;
}

/**
 * Value assessment of one side at one price. A stake is recommended only
 * when the model probability is known, the edge is positive, EV is
 * positive and the capped fractional Kelly stake is at least one cent.
 *
 * The market is de-vigged against `opposing` (the other moneyline side)
 * only when devigBlocker() allows it: same source and book, captured within
 * an hour, non-negative margin. `price` may be a bare decimal (a prop with
 * no other side, or a parlay), which is never de-vigged.
 *
 * Invariant: a side whose EV is not positive never gets a positive edge.
 * When the de-vigged edge is positive but EV is not (the model beats the
 * fair price but not the vig), the market falls back to the implied
 * probability (vigNote VIG EXCEEDS MODEL EDGE), so edge = model - 1/price,
 * which is not positive exactly when EV is not.
 */
export function assess(
  pModel: number | null | undefined,
  price: number | PriceQuote | null | undefined,
  sizing: BetSizing,
  opposing?: PriceQuote | null
): Assessment | null {
  const quote = typeof price === "number" || price == null ? null : price;
  const decimal = typeof price === "number" ? price : (price?.odds ?? null);
  if (decimal == null || !Number.isFinite(decimal) || decimal <= 1) return null;

  let vigNote: VigNote | null = null;
  if (opposing !== undefined && opposing !== null) {
    vigNote = quote ? devigBlocker(quote, opposing) : "DIFFERENT SOURCES";
  } else if (opposing === null) {
    vigNote = "ONE SIDE PRICED";
  }
  let devigged = opposing != null && vigNote === null;
  const implied = impliedProb(decimal);
  let pMarket = devigged ? devig2(decimal, (opposing as PriceQuote).odds) : implied;

  if (pModel == null || !Number.isFinite(pModel)) {
    return { pMarket, devigged, vigNote, edge: null, ev: null, kellyFull: 0, stake: 0, noBet: "NO MODEL PROBABILITY" };
  }

  const evValue = ev(pModel, decimal);
  let e = edge(pModel, pMarket);
  if (e > 0 && evValue <= 0 && devigged) {
    devigged = false;
    vigNote = "VIG EXCEEDS MODEL EDGE";
    pMarket = implied;
    e = edge(pModel, pMarket);
  }
  // Float slack: model exactly at the price (EV 0) is no edge.
  if (evValue <= 0 && e > 0) e = 0;
  const k = kelly(pModel, decimal);
  const s = stake(sizing.bankroll, k, sizing.kellyFraction, sizing.maxStakePct);
  let noBet: NoBetReason | null = null;
  if (e <= 0) noBet = "NO EDGE";
  else if (evValue <= 0) noBet = "NEGATIVE EV";
  else if (s < 0.01) noBet = "STAKE TOO SMALL";
  return { pMarket, devigged, vigNote, edge: e, ev: evValue, kellyFull: k, stake: noBet ? 0 : s, noBet };
}

/* Edge display: one precision everywhere. */

/** Edge, in points, from which a spot is value (teal) and below whose negative it is red. */
export const VALUE_EDGE_POINTS = 2;

/**
 * An edge in display points: whole points rounded half away from zero, or
 * one decimal under 1 point (so +0.4 is not shown as 0). Every edge in the
 * app (value panel, recommended bets, EDGE chips, TOP VALUE, /value) is
 * shown at this precision, and its colour and the value spot count follow
 * the shown number: 0.0199 is +2, teal and a value spot (when EV is positive).
 */
export function edgePoints(edge: number): number {
  if (!Number.isFinite(edge)) return NaN;
  // Round to 1e-6 points first so 0.015 (1.4999999...) counts as 1.5.
  const pts = Math.round(edge * 100 * 1e6) / 1e6;
  const abs = Math.abs(pts);
  const shown = abs < 1 ? Math.round(abs * 10) / 10 : Math.round(abs);
  // Under 1 point rounding can reach 1.0: show it as the whole point.
  return shown === 0 ? 0 : Math.sign(pts) * shown;
}

/** "+14", "-2", "+0.4", "0". */
export function formatEdgePoints(edge: number): string {
  const p = edgePoints(edge);
  if (!Number.isFinite(p)) return "N/A";
  if (p === 0) return "0";
  const abs = Math.abs(p);
  return `${p > 0 ? "+" : "-"}${abs < 1 ? abs.toFixed(1) : String(abs)}`;
}

/** "positive" when the shown edge is +2 or more, "negative" at -2 or less, else "neutral". */
export function edgeTier(edge: number | null): "positive" | "negative" | "neutral" | "none" {
  if (edge === null || !Number.isFinite(edge)) return "none";
  const p = edgePoints(edge);
  if (p >= VALUE_EDGE_POINTS) return "positive";
  if (p <= -VALUE_EDGE_POINTS) return "negative";
  return "neutral";
}

/**
 * Text colour for an edge, by the number shown (edgePoints): teal from +2,
 * red from -2, gray between, dim gray when there is none. Every edge in the
 * app takes its colour from here.
 */
export function edgeTone(e: number | null): string {
  const tier = edgeTier(e);
  if (tier === "none") return "text-ufc-gray-2";
  if (tier === "positive") return "text-ufc-teal";
  if (tier === "negative") return "text-ufc-red";
  return "text-ufc-gray-1";
}

/** A value spot: EV positive and an edge shown as +2 points or more. */
export function isValueSpot(edge: number | null, evValue: number | null): boolean {
  return edge !== null && evValue !== null && evValue > 0 && edgeTier(edge) === "positive";
}

/* Shapes returned by GET /api/odds?fightId= (shared by the route and the UI). */

export type OddsMarket = "moneyline" | "method" | "rounds" | "other";
export type OddsSource = "manual" | "betmma" | "demo";

export interface OddsPoint {
  id: number;
  /** Decimal price. */
  odds: number;
  source: OddsSource;
  book: string | null;
  label: string;
  /** ISO 8601 UTC. */
  capturedAt: string;
}

export interface OddsLine {
  market: OddsMarket;
  label: string;
  fighterId: number | null;
  open: OddsPoint | null;
  current: OddsPoint | null;
  /** Oldest first. */
  history: OddsPoint[];
}

export interface OddsResponse {
  fightId: number;
  /** Keyed by fighter id; both sides of the fight are always present. */
  moneyline: Record<string, OddsLine>;
  /** Keyed by selection ('bet:<normalized pick>'). */
  bets: Record<string, OddsLine>;
}

/* Display helpers. */

/** "$1,000", "$2.27": whole amounts without cents. */
export function formatMoney(amount: number): string {
  if (!Number.isFinite(amount)) return "N/A";
  const whole = Math.abs(amount - Math.round(amount)) < 0.005;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(amount);
}

/** Signed money: "+$3.80", "-$6.40", "$0". */
export function formatSignedMoney(amount: number): string {
  if (!Number.isFinite(amount)) return "N/A";
  const rounded = Math.round(amount * 100) / 100;
  if (rounded === 0) return "$0";
  return (rounded > 0 ? "+" : "-") + formatMoney(Math.abs(rounded));
}

/**
 * Label for a Kelly fraction: "1/4", "1/2", "1/8", "FULL", or a percentage.
 * ASCII on purpose: the mono font has no vulgar fraction glyphs.
 */
export function kellyLabel(fraction: number): string {
  const known: Record<string, string> = { "1": "FULL", "0.5": "1/2", "0.25": "1/4", "0.125": "1/8" };
  return known[String(fraction)] ?? `${Math.round(fraction * 1000) / 10}%`;
}

/** Percentage with up to `digits` decimals, trailing zeros dropped: 0.05 is "5%". */
export function formatPct(fraction: number, digits = 1): string {
  if (!Number.isFinite(fraction)) return "N/A";
  return `${Number((fraction * 100).toFixed(digits))}%`;
}

/**
 * Short age of a capture time (ISO or SQLite UTC) relative to `now` (ms), in
 * the freshness strip's words (formatAge in src/lib/freshness.ts): "JUST
 * NOW", "5 MIN AGO", "2 H AGO", "3 D AGO". Empty when the time is unreadable.
 */
export function formatAge(iso: string, now: number): string {
  const t = capturedAtMs(iso);
  if (!Number.isFinite(t)) return "";
  return formatElapsed(now - t);
}
