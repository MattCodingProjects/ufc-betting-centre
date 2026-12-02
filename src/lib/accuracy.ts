/**
 * Shared accuracy logic: which AI prediction counts for a fight, and pure
 * scoring helpers (Brier score, log loss, calibration buckets).
 *
 * The analyser writes two AI rows per fight (the pick and its complement),
 * so "the AI pick" is always chosen with AI_PICK_SQL / AI_PICK_CTE: per
 * fight, the AI row with the highest confidence, ties broken by non-null
 * reasoning, then latest created_at, then highest id.
 *
 * Usage in a query:
 *
 *   db.prepare(`WITH ${AI_PICK_CTE}
 *     SELECT f.id, ap.picked_fighter_id
 *     FROM fights f LEFT JOIN ai_pick ap ON ap.fight_id = f.id`)
 *
 * The fragment covers every fight with an AI prediction (decided or not);
 * filter on `f.winner_id IS NOT NULL` yourself when scoring.
 */

/**
 * SELECT (no trailing semicolon, no parameters) yielding one row per fight
 * with an AI prediction. Columns: fight_id, prediction_id, picked_fighter_id,
 * confidence, method_of_victory, reasoning, created_at.
 */
export const AI_PICK_SQL = `SELECT fight_id, prediction_id, picked_fighter_id, confidence,
       method_of_victory, reasoning, created_at
FROM (
  SELECT p.fight_id, p.id AS prediction_id, p.picked_fighter_id, p.confidence,
         p.method_of_victory, p.reasoning, p.created_at,
         ROW_NUMBER() OVER (
           PARTITION BY p.fight_id
           ORDER BY p.confidence DESC,
                    (p.reasoning IS NOT NULL) DESC,
                    p.created_at DESC,
                    p.id DESC
         ) AS ai_rn
  FROM predictions p
  WHERE p.source_type = 'ai'
)
WHERE ai_rn = 1`;

/** `ai_pick AS (...)`, for use after WITH (add more CTEs with a comma). */
export const AI_PICK_CTE = `ai_pick AS (${AI_PICK_SQL})`;

/**
 * One scored forecast: `p` is the probability the forecaster gave to the
 * side it picked (the AI confidence), `hit` whether that side won.
 */
export interface ScoredPick {
  p: number;
  hit: boolean;
}

/** Clamp a probability into [eps, 1 - eps] (default eps 1e-6). */
export function clampProb(p: number, eps = 1e-6): number {
  if (!Number.isFinite(p)) return 0.5;
  return Math.min(1 - eps, Math.max(eps, p));
}

/**
 * Mean Brier score, mean of (p - outcome)^2. 0 is perfect, 0.25 is a coin
 * flip (always 0.5). Returns null for an empty list.
 */
export function brier(picks: readonly ScoredPick[]): number | null {
  if (picks.length === 0) return null;
  let sum = 0;
  for (const { p, hit } of picks) sum += (p - (hit ? 1 : 0)) ** 2;
  return sum / picks.length;
}

/**
 * Mean log loss (natural log), mean of -ln(probability given to what
 * happened). p is clamped with clampProb so a confident miss stays finite.
 * A coin flip scores ln 2 (about 0.693). Returns null for an empty list.
 */
export function logLoss(picks: readonly ScoredPick[], eps = 1e-6): number | null {
  if (picks.length === 0) return null;
  let sum = 0;
  for (const { p, hit } of picks) {
    const q = clampProb(p, eps);
    sum += -Math.log(hit ? q : 1 - q);
  }
  return sum / picks.length;
}

/**
 * Calibration bucket edges: [.5,.55) [.55,.6) [.6,.65) [.65,.7) [.7,.8) [.8,1].
 * Each bucket is [lo, hi) except the last, which includes 1.
 */
export const CALIBRATION_EDGES = [0.5, 0.55, 0.6, 0.65, 0.7, 0.8, 1] as const;

export interface CalibrationBucket {
  lo: number;
  hi: number;
  n: number;
  /** Mean p of the picks in the bucket, null when n is 0. */
  predicted_avg: number | null;
  /** Share of picks in the bucket that won, null when n is 0. */
  hit_rate: number | null;
}

/**
 * Groups picks into the CALIBRATION_EDGES buckets. Every pick lands in
 * exactly one bucket, so the counts sum to picks.length: p below 0.5 goes to
 * the first bucket and p above 1 to the last. Empty buckets are kept.
 */
export function bucketize(
  picks: readonly ScoredPick[],
  edges: readonly number[] = CALIBRATION_EDGES
): CalibrationBucket[] {
  const count = edges.length - 1;
  const n = new Array<number>(count).fill(0);
  const pSum = new Array<number>(count).fill(0);
  const hits = new Array<number>(count).fill(0);
  for (const { p, hit } of picks) {
    let i = 0;
    while (i < count - 1 && p >= edges[i + 1]) i++;
    n[i]++;
    pSum[i] += p;
    if (hit) hits[i]++;
  }
  return n.map((k, i) => ({
    lo: edges[i],
    hi: edges[i + 1],
    n: k,
    predicted_avg: k ? pSum[i] / k : null,
    hit_rate: k ? hits[i] / k : null,
  }));
}

/** Rounds to `digits` decimals, passing null through (for JSON output). */
export function round(x: number | null, digits = 4): number | null {
  if (x === null || !Number.isFinite(x)) return null;
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

/** Hit count and scores for one slice of AI picks (an event, a weight class). */
export interface AccuracyGroup {
  key: string;
  label: string;
  n: number;
  correct: number;
  /** Whole percent, null when n is 0. */
  accuracy: number | null;
  brier: number | null;
}

export interface EventAccuracy extends AccuracyGroup {
  eventId: number;
  date: string;
}

/**
 * A reference forecaster scored on the decided fights where both it and the
 * AI have a pick, with the AI's numbers on those same fights.
 */
export interface Baseline {
  n: number;
  correct: number;
  accuracy: number | null;
  brier: number | null;
  aiCorrect: number;
  aiBrier: number | null;
}

/** GET /api/accuracy (always present; the shape predates ?detail=1). */
export interface AccuracySummary {
  accuracy: number | null;
  correct: number;
  total: number;
  message?: string;
}

/** GET /api/accuracy?detail=1: the summary plus the breakdown. */
export interface AccuracyDetail extends AccuracySummary {
  brier: number | null;
  logLoss: number | null;
  calibration: CalibrationBucket[];
  byCardPosition: AccuracyGroup[];
  byWeightClass: AccuracyGroup[];
  /** AI picks that named a method on fights with a known method; correct = winner and method right. */
  method: { n: number; correct: number };
  baselines: {
    coinflipBrier: 0.25;
    /** Majority of critics per fight (ties excluded); p = majority vote share. */
    criticConsensus: Baseline;
    /** Shorter closing moneyline (last snapshot before the event start); p = de-vigged price. */
    marketFavourite: Baseline;
  };
  /** Most recent event first. */
  byEvent: EventAccuracy[];
}
