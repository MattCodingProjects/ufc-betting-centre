import { enumParam, intParam, jsonError, jsonOk, withErrorHandling } from "@/lib/api";
import { getDb } from "@/lib/db";
import { EVENT_IS_CURRENT, EVENT_IS_PAST } from "@/lib/eventDates";
import { compareWeightClasses, matchesQuery, weightClassFromBout, winPct } from "@/lib/fighters";

/**
 * GET /api/fighters/search
 *
 *   q            name or nickname, accent and case insensitive (max 100 chars)
 *   weightClass  exact division, case insensitive (max 60 chars), e.g. "Lightweight"
 *   scope        upcoming (on a current card) | all (default)
 *   sort         name (default) | record | winpct | recent
 *   limit        1 to 200, default 50
 *
 * A fighter's division is fighters.weight_class, or else the label of their
 * latest bout without " Bout" / " Title Bout". `weight_classes` lists the
 * divisions in scope with the number of fighters matching `q` in each, so
 * filter chips stay put while the query changes.
 */

const SCOPES = ["upcoming", "all"] as const;
const SORTS = ["name", "record", "winpct", "recent"] as const;
const MAX_QUERY = 100;
const MAX_WEIGHT_CLASS = 60;

interface FighterRow {
  id: number;
  name: string;
  nickname: string | null;
  photo_url: string | null;
  record_wins: number;
  record_losses: number;
  record_draws: number;
  weight_class: string | null;
}

interface BoutRow {
  fighter_id: number;
  fight_id: number;
  event_id: number;
  event_name: string;
  date: string | null;
  weight_class: string | null;
  decided: number;
  is_past: number;
  is_current: number;
}

interface NextBout {
  fight_id: number;
  event_id: number;
  event_name: string;
  date: string;
}

interface SearchFighter {
  id: number;
  name: string;
  nickname: string | null;
  photo_url: string | null;
  record_wins: number;
  record_losses: number;
  record_draws: number;
  record: string;
  weight_class: string | null;
  win_pct: number | null;
  /** Date of the latest bout that has happened (past card or recorded result). */
  last_fight_date: string | null;
  /** Soonest bout on a current card, if any. */
  next_bout: NextBout | null;
}

// Every bout from each fighter's side, newest first; TBA cards ('' or NULL
// date) count as newest because they have not happened yet.
const BOUTS_SQL = `
  WITH sides AS (
    SELECT fighter_a_id AS fighter_id, id AS fight_id, event_id, weight_class, winner_id, result_method FROM fights
    UNION ALL
    SELECT fighter_b_id, id, event_id, weight_class, winner_id, result_method FROM fights
  )
  SELECT s.fighter_id, s.fight_id, s.event_id, e.name AS event_name, e.date, s.weight_class,
    (s.winner_id IS NOT NULL OR s.result_method IS NOT NULL) AS decided,
    ${EVENT_IS_PAST} AS is_past,
    ${EVENT_IS_CURRENT} AS is_current
  FROM sides s JOIN events e ON e.id = s.event_id
  ORDER BY CASE WHEN e.date IS NULL OR e.date = '' THEN '9999-12-31' ELSE e.date END DESC, s.fight_id DESC
`;

function textParam(params: URLSearchParams, name: string, max: number) {
  const raw = params.get(name);
  const value = raw === null ? "" : raw.trim();
  if (value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    return { ok: false as const, response: jsonError(400, `Invalid ${name} (at most ${max} characters)`) };
  }
  return { ok: true as const, value };
}

function byName(a: SearchFighter, b: SearchFighter) {
  return a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.id - b.id;
}

const SORTERS: Record<(typeof SORTS)[number], (a: SearchFighter, b: SearchFighter) => number> = {
  name: byName,
  record: (a, b) =>
    b.record_wins - a.record_wins || a.record_losses - b.record_losses || byName(a, b),
  winpct: (a, b) =>
    (b.win_pct ?? -1) - (a.win_pct ?? -1) ||
    b.record_wins + b.record_losses + b.record_draws - (a.record_wins + a.record_losses + a.record_draws) ||
    byName(a, b),
  recent: (a, b) => {
    if (a.last_fight_date !== b.last_fight_date) {
      if (!a.last_fight_date) return 1;
      if (!b.last_fight_date) return -1;
      return a.last_fight_date < b.last_fight_date ? 1 : -1;
    }
    return byName(a, b);
  },
};

async function searchFighters(request: Request) {
  const params = new URL(request.url).searchParams;

  const q = textParam(params, "q", MAX_QUERY);
  if (!q.ok) return q.response;
  const weightClass = textParam(params, "weightClass", MAX_WEIGHT_CLASS);
  if (!weightClass.ok) return weightClass.response;
  const scope = enumParam(params, "scope", SCOPES, { defaultValue: "all" });
  if (!scope.ok) return scope.response;
  const sort = enumParam(params, "sort", SORTS, { defaultValue: "name" });
  if (!sort.ok) return sort.response;
  const limit = intParam(params, "limit", { defaultValue: 50, min: 1, max: 200 });
  if (!limit.ok) return limit.response;

  const db = getDb();
  const fighters = db
    .prepare(
      `SELECT id, name, nickname, photo_url, record_wins, record_losses, record_draws, weight_class
       FROM fighters`
    )
    .all() as FighterRow[];
  const bouts = db.prepare(BOUTS_SQL).all() as BoutRow[];

  const latestLabel = new Map<number, string>();
  const lastFought = new Map<number, string>();
  const nextBout = new Map<number, NextBout>();
  for (const b of bouts) {
    const label = weightClassFromBout(b.weight_class);
    if (label && !latestLabel.has(b.fighter_id)) latestLabel.set(b.fighter_id, label);
    const date = b.date ?? "";
    if ((b.is_past === 1 || b.decided === 1) && date && !lastFought.has(b.fighter_id)) {
      lastFought.set(b.fighter_id, date);
    }
    // Rows run newest first, so the last current bout seen is the soonest;
    // a dated bout wins over a TBA one.
    if (b.is_current === 1) {
      const seen = nextBout.get(b.fighter_id);
      if (!seen || date !== "" || seen.date === "") {
        nextBout.set(b.fighter_id, {
          fight_id: b.fight_id,
          event_id: b.event_id,
          event_name: b.event_name,
          date,
        });
      }
    }
  }

  const inScope: SearchFighter[] = [];
  for (const f of fighters) {
    if (scope.value === "upcoming" && !nextBout.has(f.id)) continue;
    inScope.push({
      id: f.id,
      name: f.name,
      nickname: f.nickname,
      photo_url: f.photo_url,
      record_wins: f.record_wins,
      record_losses: f.record_losses,
      record_draws: f.record_draws,
      record: `${f.record_wins}-${f.record_losses}-${f.record_draws}`,
      weight_class: f.weight_class?.trim() || latestLabel.get(f.id) || null,
      win_pct: winPct(f.record_wins, f.record_losses, f.record_draws),
      last_fight_date: lastFought.get(f.id) ?? null,
      next_bout: nextBout.get(f.id) ?? null,
    });
  }

  const classCounts = new Map<string, { name: string; count: number }>();
  for (const f of inScope) {
    if (!f.weight_class) continue;
    const key = f.weight_class.toLowerCase();
    if (!classCounts.has(key)) classCounts.set(key, { name: f.weight_class, count: 0 });
  }

  const wanted = weightClass.value.toLowerCase();
  const matches: SearchFighter[] = [];
  for (const f of inScope) {
    if (!matchesQuery(q.value, [f.name, f.nickname])) continue;
    if (f.weight_class) classCounts.get(f.weight_class.toLowerCase())!.count += 1;
    if (wanted && f.weight_class?.toLowerCase() !== wanted) continue;
    matches.push(f);
  }
  matches.sort(SORTERS[sort.value]);

  const weightClasses = [...classCounts.values()].sort((a, b) => compareWeightClasses(a.name, b.name));

  return jsonOk({
    fighters: matches.slice(0, limit.value),
    total: matches.length,
    weight_classes: weightClasses,
  });
}

export const GET = withErrorHandling("GET /api/fighters/search", searchFighters);
