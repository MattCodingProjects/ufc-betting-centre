/**
 * Pure odds maths shared by the odds API and the fight page value panel.
 *
 * Prices are decimal odds internally (2.50 means a $1 stake returns $2.50).
 * Probabilities are fractions in [0, 1]. Edges are fractions too; the UI
 * shows them as percentage points.
 */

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

export type NoBetReason = "NO MODEL PROBABILITY" | "NO PRICE" | "NO EDGE" | "NEGATIVE EV" | "STAKE TOO SMALL";

export interface Assessment {
  /** Market probability the edge is measured against. */
  pMarket: number;
  /** True when pMarket is de-vigged from both sides, false when it is the raw implied probability. */
  devigged: boolean;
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
 * `opposingDecimal`, when given, is used to de-vig the market (only when
 * the two prices carry a non-negative margin).
 */
export function assess(
  pModel: number | null | undefined,
  decimal: number | null | undefined,
  sizing: BetSizing,
  opposingDecimal?: number | null
): Assessment | null {
  if (decimal == null || !Number.isFinite(decimal) || decimal <= 1) return null;
  // De-vig only a coherent market. Prices summing under 100% (sides taken
  // from different books or times) would inflate both fair probabilities.
  const devigged =
    opposingDecimal != null &&
    Number.isFinite(opposingDecimal) &&
    opposingDecimal > 1 &&
    overround2(decimal, opposingDecimal) >= 0;
  const pMarket = devigged ? devig2(decimal, opposingDecimal as number) : impliedProb(decimal);

  if (pModel == null || !Number.isFinite(pModel)) {
    return { pMarket, devigged, edge: null, ev: null, kellyFull: 0, stake: 0, noBet: "NO MODEL PROBABILITY" };
  }

  const e = edge(pModel, pMarket);
  const evValue = ev(pModel, decimal);
  const k = kelly(pModel, decimal);
  const s = stake(sizing.bankroll, k, sizing.kellyFraction, sizing.maxStakePct);
  let noBet: NoBetReason | null = null;
  if (e <= 0) noBet = "NO EDGE";
  else if (evValue <= 0) noBet = "NEGATIVE EV";
  else if (s < 0.01) noBet = "STAKE TOO SMALL";
  return { pMarket, devigged, edge: e, ev: evValue, kellyFull: k, stake: noBet ? 0 : s, noBet };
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

/** Short age of an ISO timestamp relative to `now` (ms): "JUST NOW", "5M AGO", "2H AGO", "3D AGO". */
export function formatAge(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const minutes = Math.floor((now - t) / 60000);
  if (minutes < 1) return "JUST NOW";
  if (minutes < 60) return `${minutes}M AGO`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}H AGO`;
  return `${Math.floor(hours / 24)}D AGO`;
}
