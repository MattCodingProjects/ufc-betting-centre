import type { NextRequest } from "next/server";
import { enumParam, jsonOk, withErrorHandling } from "@/lib/api";
import { getDb } from "@/lib/db";
import {
  AI_PICK_CTE,
  type AccuracyDetail,
  type AccuracyGroup,
  type AccuracySummary,
  type Baseline,
  type EventAccuracy,
  type ScoredPick,
  brier,
  bucketize,
  logLoss,
  round,
} from "@/lib/accuracy";

/**
 * GET /api/accuracy            -> { accuracy, correct, total } (unchanged shape)
 * GET /api/accuracy?detail=1   -> the same plus Brier, log loss, calibration,
 *                                 breakdowns and baselines (AccuracyDetail).
 *
 * Every number scores one AI pick per decided fight (AI_PICK_CTE). Draws and
 * no contests have no winner_id and are left out.
 */

interface PickRow {
  fight_id: number;
  event_id: number;
  event_name: string;
  event_date: string;
  card_position: string;
  weight_class: string;
  winner_id: number;
  result_method: string | null;
  picked_fighter_id: number;
  confidence: number;
  method_of_victory: string | null;
}

interface Pick extends ScoredPick {
  row: PickRow;
}

// Odds snapshots count toward the closing line only if captured before this
// time on the event date (UTC). Events store a date only; 22:00 UTC is about
// when early prelims start for a US evening card.
const EVENT_START_OFFSET = "+22 hours";

function pct(correct: number, n: number): number | null {
  return n ? Math.round((correct / n) * 100) : null;
}

function summarise(picks: readonly Pick[]) {
  const correct = picks.filter((p) => p.hit).length;
  return { n: picks.length, correct, accuracy: pct(correct, picks.length), brier: round(brier(picks)) };
}

function groupBy(
  picks: readonly Pick[],
  keyOf: (r: PickRow) => string,
  labelOf: (key: string) => string,
  order: (a: AccuracyGroup, b: AccuracyGroup) => number
): AccuracyGroup[] {
  const groups = new Map<string, Pick[]>();
  for (const p of picks) {
    const key = keyOf(p.row);
    const list = groups.get(key);
    if (list) list.push(p);
    else groups.set(key, [p]);
  }
  return [...groups.entries()]
    .map(([key, list]) => ({ key, label: labelOf(key), ...summarise(list) }))
    .sort(order);
}

/** "Welterweight Title Bout" and "Welterweight Bout" both become "Welterweight". */
function weightClassKey(raw: string): string {
  const s = raw
    .replace(/\b(interim\s+)?(title\s+)?bout\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return s || "Unknown";
}

/** Folds method spellings ("TKO", "KO/TKO", "Decision - Unanimous") into one key. */
function methodKey(raw: string | null): string | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (/^(t?ko|ko\s*\/\s*tko)\b/.test(s)) return "ko";
  if (s.startsWith("sub")) return "sub";
  if (s.startsWith("dec")) return "dec";
  return s;
}

const CARD_ORDER: Record<string, number> = { main: 0, prelim: 1, early: 2 };

function cardLabel(key: string): string {
  if (key === "main") return "MAIN CARD";
  if (key === "prelim") return "PRELIMS";
  if (key === "early") return "EARLY PRELIMS";
  return key.toUpperCase();
}

function baseline(
  picks: readonly Pick[],
  forecasts: Map<number, ScoredPick>
): Baseline {
  const mine: ScoredPick[] = [];
  const ai: Pick[] = [];
  for (const p of picks) {
    const f = forecasts.get(p.row.fight_id);
    if (!f) continue;
    mine.push(f);
    ai.push(p);
  }
  const correct = mine.filter((f) => f.hit).length;
  return {
    n: mine.length,
    correct,
    accuracy: pct(correct, mine.length),
    brier: round(brier(mine)),
    aiCorrect: ai.filter((p) => p.hit).length,
    aiBrier: round(brier(ai)),
  };
}

function criticConsensus(): Map<number, ScoredPick> {
  // Latest pick per critic per decided fight, counted per side.
  const rows = getDb()
    .prepare(
      `WITH cp AS (
         SELECT p.fight_id, p.picked_fighter_id
         FROM predictions p
         WHERE p.source_type = 'critic'
           AND p.id IN (SELECT MAX(id) FROM predictions
                        WHERE source_type = 'critic' GROUP BY source_name, fight_id)
       )
       SELECT cp.fight_id, cp.picked_fighter_id, f.winner_id, COUNT(*) AS votes
       FROM cp JOIN fights f ON f.id = cp.fight_id
       WHERE f.winner_id IS NOT NULL
         AND cp.picked_fighter_id IN (f.fighter_a_id, f.fighter_b_id)
       GROUP BY cp.fight_id, cp.picked_fighter_id`
    )
    .all() as { fight_id: number; picked_fighter_id: number; winner_id: number; votes: number }[];

  const byFight = new Map<number, typeof rows>();
  for (const r of rows) {
    const list = byFight.get(r.fight_id);
    if (list) list.push(r);
    else byFight.set(r.fight_id, [r]);
  }
  const out = new Map<number, ScoredPick>();
  for (const [fightId, sides] of byFight) {
    sides.sort((a, b) => b.votes - a.votes);
    if (sides.length > 1 && sides[0].votes === sides[1].votes) continue; // split vote
    const total = sides.reduce((s, r) => s + r.votes, 0);
    out.set(fightId, { p: sides[0].votes / total, hit: sides[0].picked_fighter_id === sides[0].winner_id });
  }
  return out;
}

function marketFavourite(): Map<number, ScoredPick> {
  const rows = getDb()
    .prepare(
      `SELECT f.id AS fight_id, f.fighter_a_id, f.fighter_b_id, f.winner_id,
         (SELECT o.odds_decimal FROM odds_snapshots o
          WHERE o.fight_id = f.id AND o.market = 'moneyline'
            AND o.selection = 'ml:' || f.fighter_a_id
            AND o.captured_at < datetime(e.date, @offset)
          ORDER BY o.captured_at DESC, o.id DESC LIMIT 1) AS odds_a,
         (SELECT o.odds_decimal FROM odds_snapshots o
          WHERE o.fight_id = f.id AND o.market = 'moneyline'
            AND o.selection = 'ml:' || f.fighter_b_id
            AND o.captured_at < datetime(e.date, @offset)
          ORDER BY o.captured_at DESC, o.id DESC LIMIT 1) AS odds_b
       FROM fights f JOIN events e ON e.id = f.event_id
       WHERE f.winner_id IS NOT NULL`
    )
    .all({ offset: EVENT_START_OFFSET }) as {
    fight_id: number;
    fighter_a_id: number;
    fighter_b_id: number;
    winner_id: number;
    odds_a: number | null;
    odds_b: number | null;
  }[];

  const out = new Map<number, ScoredPick>();
  for (const r of rows) {
    if (r.odds_a === null || r.odds_b === null || r.odds_a === r.odds_b) continue;
    const ia = 1 / r.odds_a;
    const ib = 1 / r.odds_b;
    const favIsA = r.odds_a < r.odds_b;
    const fav = favIsA ? r.fighter_a_id : r.fighter_b_id;
    out.set(r.fight_id, { p: (favIsA ? ia : ib) / (ia + ib), hit: fav === r.winner_id });
  }
  return out;
}

function detail(picks: Pick[], summary: AccuracySummary): AccuracyDetail {
  const withMethod = picks.filter(
    (p) => methodKey(p.row.method_of_victory) !== null && methodKey(p.row.result_method) !== null
  );
  const methodCorrect = withMethod.filter(
    (p) => p.hit && methodKey(p.row.method_of_victory) === methodKey(p.row.result_method)
  ).length;

  const events = new Map<number, Pick[]>();
  for (const p of picks) {
    const list = events.get(p.row.event_id);
    if (list) list.push(p);
    else events.set(p.row.event_id, [p]);
  }
  const byEvent: EventAccuracy[] = [...events.entries()]
    .map(([eventId, list]) => ({
      key: String(eventId),
      label: list[0].row.event_name,
      eventId,
      date: list[0].row.event_date,
      ...summarise(list),
    }))
    .sort((a, b) => (a.date === b.date ? b.eventId - a.eventId : a.date < b.date ? 1 : -1));

  return {
    ...summary,
    brier: round(brier(picks)),
    logLoss: round(logLoss(picks)),
    calibration: bucketize(picks).map((b) => ({
      ...b,
      predicted_avg: round(b.predicted_avg),
      hit_rate: round(b.hit_rate),
    })),
    byCardPosition: groupBy(
      picks,
      (r) => r.card_position || "unknown",
      cardLabel,
      (a, b) => (CARD_ORDER[a.key] ?? 9) - (CARD_ORDER[b.key] ?? 9) || a.key.localeCompare(b.key)
    ),
    byWeightClass: groupBy(
      picks,
      (r) => weightClassKey(r.weight_class),
      (k) => k.toUpperCase(),
      (a, b) => b.n - a.n || a.key.localeCompare(b.key)
    ),
    method: { n: withMethod.length, correct: methodCorrect },
    baselines: {
      coinflipBrier: 0.25,
      criticConsensus: baseline(picks, criticConsensus()),
      marketFavourite: baseline(picks, marketFavourite()),
    },
    byEvent,
  };
}

async function getAccuracy(request: NextRequest) {
  const detailParam = enumParam(request, "detail", ["0", "1", "false", "true"] as const, {
    defaultValue: "0",
  });
  if (!detailParam.ok) return detailParam.response;
  const wantDetail = detailParam.value === "1" || detailParam.value === "true";

  const rows = getDb()
    .prepare(
      `WITH ${AI_PICK_CTE}
       SELECT f.id AS fight_id, f.event_id, e.name AS event_name, e.date AS event_date,
              f.card_position, f.weight_class, f.winner_id, f.result_method,
              ap.picked_fighter_id, ap.confidence, ap.method_of_victory
       FROM fights f
       JOIN ai_pick ap ON ap.fight_id = f.id
       JOIN events e ON e.id = f.event_id
       WHERE f.winner_id IS NOT NULL
       ORDER BY e.date DESC, f.bout_order DESC, f.id`
    )
    .all() as PickRow[];

  const picks: Pick[] = rows.map((row) => ({
    row,
    p: row.confidence,
    hit: row.picked_fighter_id === row.winner_id,
  }));

  const total = picks.length;
  const correct = picks.filter((p) => p.hit).length;
  const summary: AccuracySummary =
    total === 0
      ? { accuracy: null, correct: 0, total: 0, message: "No completed events with predictions yet" }
      : { accuracy: pct(correct, total), correct, total };

  return jsonOk(wantDetail ? detail(picks, summary) : summary);
}

export const GET = withErrorHandling("GET /api/accuracy", getAccuracy);
