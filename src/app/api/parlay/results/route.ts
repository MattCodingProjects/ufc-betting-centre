import type { NextRequest } from "next/server";
import { jsonError, jsonOk, parseId, withErrorHandling } from "@/lib/api";
import { getDb } from "@/lib/db";
import { scheduledRoundsSql, titleBoutSql, type FightResult } from "@/lib/parlay";

interface FightResultRow {
  id: number;
  fighter_a_id: number;
  fighter_a_name: string;
  fighter_b_id: number;
  fighter_b_name: string;
  winner_id: number | null;
  result_method: string | null;
  result_round: number | null;
  result_time: string | null;
  result_detail: string | null;
  scheduled_rounds: number;
  title_bout: number;
}

// Upper bound on fight ids per request; keeps the IN (...) list small.
const MAX_IDS = 100;

// Draw and No Contest have no winner but are still final results.
const NO_WINNER_METHODS = new Set(["draw", "no contest"]);

// Parses `?ids=1,2,3`. Returns null when the param is absent, an error string
// when it is malformed, or the de-duplicated list of positive integer ids.
// Blank entries are skipped, so `ids=` and `ids=1,,2` are accepted.
function parseIds(raw: string | null): number[] | string | null {
  if (raw === null) return null;
  const parts = raw.split(",").map((s) => s.trim()).filter((s) => s !== "");
  const ids = new Set<number>();
  for (const part of parts) {
    const n = parseId(part);
    if (n === null) return `Invalid fight id: ${part.slice(0, 32)}`;
    ids.add(n);
  }
  if (ids.size > MAX_IDS) return `Too many fight ids (max ${MAX_IDS})`;
  return [...ids];
}

const SELECT = `SELECT f.id, f.fighter_a_id, fa.name AS fighter_a_name,
         f.fighter_b_id, fb.name AS fighter_b_name, f.winner_id,
         f.result_method, f.result_round, f.result_time, f.result_detail,
         ${scheduledRoundsSql("f")} AS scheduled_rounds,
         ${titleBoutSql("f")} AS title_bout
       FROM fights f
       JOIN fighters fa ON fa.id = f.fighter_a_id
       JOIN fighters fb ON fb.id = f.fighter_b_id`;

/**
 * GET /api/parlay/results?ids=1,2,3
 *
 * Result of each requested fight (no date window). Without `ids`, fights of
 * events from the last week. A fight is `final` once it has a winner, or a
 * Draw or No Contest result; the parlay page grades legs from the winner,
 * method, round, clock and detail (see src/lib/parlay.ts). `scheduledRounds`
 * is 5 for title bouts and main events (highest bout_order of the event),
 * else 3; `titleBout` is true when the weight class names a title bout.
 * `resultDetail` is the method detail ("Unanimous", "Technical Unanimous").
 */
async function getParlayResults(request: NextRequest) {
  const parsed = parseIds(request.nextUrl.searchParams.get("ids"));
  if (typeof parsed === "string") return jsonError(400, parsed);

  const db = getDb();
  let rows: FightResultRow[];

  if (parsed === null) {
    rows = db
      .prepare(
        `${SELECT}
         JOIN events e ON f.event_id = e.id
         WHERE e.date >= date('now', '-7 day')`
      )
      .all() as FightResultRow[];
  } else if (parsed.length === 0) {
    rows = [];
  } else {
    const placeholders = parsed.map(() => "?").join(",");
    rows = db.prepare(`${SELECT} WHERE f.id IN (${placeholders})`).all(...parsed) as FightResultRow[];
  }

  const results: FightResult[] = rows.map((r) => {
    const noWinner = r.result_method !== null && NO_WINNER_METHODS.has(r.result_method.trim().toLowerCase());
    const final = r.winner_id !== null || noWinner;
    return {
      fightId: r.id,
      fighterAId: r.fighter_a_id,
      fighterAName: r.fighter_a_name,
      fighterBId: r.fighter_b_id,
      fighterBName: r.fighter_b_name,
      winnerId: r.winner_id,
      resultMethod: final ? r.result_method : null,
      resultRound: final ? r.result_round : null,
      resultTime: final ? r.result_time : null,
      resultDetail: final ? r.result_detail : null,
      status: final ? "final" : "pending",
      scheduledRounds: r.scheduled_rounds,
      titleBout: r.title_bout === 1,
    };
  });

  return jsonOk(results);
}

export const GET = withErrorHandling("GET /api/parlay/results", getParlayResults);
