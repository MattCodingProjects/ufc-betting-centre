import { getDb } from "@/lib/db";
import { intParam, jsonError, jsonOk, withErrorHandling } from "@/lib/api";
import { AI_PICK_CTE } from "@/lib/accuracy";

/**
 * GET /api/critics/leaderboard?minPicks=3&since=YYYY-MM-DD
 *
 * Scores every critic on decided fights (winner known; draws and no contests
 * are skipped). A critic's pick for a fight is their latest prediction row
 * for it. Two extra rows join the critics: the AI (one pick per fight, see
 * AI_PICK_CTE) and the critic CONSENSUS (majority pick per fight, ties left
 * out). Rows are ranked by the 95% Wilson lower bound of the hit rate, which
 * discounts small samples.
 */

type RowKind = "critic" | "ai" | "consensus";

interface LeaderboardRow {
  rank: number;
  kind: RowKind;
  /** Stable key: the critic's source_name, or "AI" / "CONSENSUS". */
  source_name: string;
  /** Name without the group prefix ("BetMMA: X" gives "X"). */
  label: string;
  /** Prefix before ":" in the source name, else the whole name. */
  group: string;
  picks: number;
  correct: number;
  wrong: number;
  /** correct / picks, 0 to 1. */
  hit_rate: number;
  /** 95% Wilson score lower bound of hit_rate, 0 to 1. */
  wilson: number;
  /** Picks with a recorded decimal price. */
  priced: number;
  /** Profit in units staking 1 on every priced pick; null when none priced. */
  units: number | null;
  /** units / priced; null when none priced. */
  roi: number | null;
  /** Date of the latest scored event. */
  last_pick: string | null;
  /** Up to the last 10 results, oldest first: "W" hit, "L" miss. */
  form: string;
}

interface LeaderboardResponse {
  minPicks: number;
  since: string | null;
  /** Decided fights in range (winner known). */
  resolvedFights: number;
  rows: LeaderboardRow[];
}

const Z95 = 1.959963984540054;
const FORM_LENGTH = 10;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 95% Wilson score interval lower bound for k successes out of n. */
function wilsonLower(k: number, n: number, z = Z95): number {
  if (n <= 0) return 0;
  const p = k / n;
  const z2 = z * z;
  const centre = p + z2 / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return Math.max(0, (centre - margin) / (1 + z2 / n));
}

function round(x: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

/** Valid calendar date "YYYY-MM-DD", rejecting rollovers like 2026-02-31. */
function isCalendarDate(raw: string): boolean {
  const m = DATE_RE.exec(raw);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

function splitName(sourceName: string): { group: string; label: string } {
  const i = sourceName.indexOf(":");
  if (i <= 0) return { group: sourceName, label: sourceName };
  const group = sourceName.slice(0, i).trim();
  const label = sourceName.slice(i + 1).trim();
  return { group: group || sourceName, label: label || sourceName };
}

/** One scored pick, newest first in every list built from these. */
interface ScoredRow {
  source_name: string;
  fight_id: number;
  picked_fighter_id: number;
  winner_id: number;
  date: string | null;
}

/** "W"/"L" for the newest FORM_LENGTH picks, returned oldest first. */
function formOf(newestFirst: boolean[]): string {
  return newestFirst
    .slice(0, FORM_LENGTH)
    .reverse()
    .map((hit) => (hit ? "W" : "L"))
    .join("");
}

const CRITIC_PICKS_CTE = `picks AS (
  SELECT p.source_name, p.fight_id, p.picked_fighter_id, p.odds_decimal
  FROM predictions p
  WHERE p.source_type = 'critic'
    AND p.id IN (SELECT MAX(id) FROM predictions WHERE source_type = 'critic' GROUP BY source_name, fight_id))`;

const CRITIC_AGG_SQL = `WITH ${CRITIC_PICKS_CTE}
SELECT k.source_name, COUNT(*) AS picks,
  SUM(k.picked_fighter_id = f.winner_id) AS correct,
  SUM(k.odds_decimal IS NOT NULL) AS priced,
  SUM(CASE WHEN k.odds_decimal IS NULL THEN 0
           WHEN k.picked_fighter_id = f.winner_id THEN k.odds_decimal - 1 ELSE -1 END) AS units,
  MAX(e.date) AS last_pick
FROM picks k JOIN fights f ON f.id = k.fight_id JOIN events e ON e.id = f.event_id
WHERE f.winner_id IS NOT NULL AND (:since IS NULL OR e.date >= :since)
GROUP BY k.source_name HAVING COUNT(*) >= :minPicks`;

const ORDER_NEWEST = `ORDER BY e.date DESC, f.bout_order DESC, f.id DESC`;

const CRITIC_ROWS_SQL = `WITH ${CRITIC_PICKS_CTE}
SELECT k.source_name, k.fight_id, k.picked_fighter_id, f.winner_id, e.date
FROM picks k JOIN fights f ON f.id = k.fight_id JOIN events e ON e.id = f.event_id
WHERE f.winner_id IS NOT NULL AND (:since IS NULL OR e.date >= :since)
${ORDER_NEWEST}`;

const AI_ROWS_SQL = `WITH ${AI_PICK_CTE}
SELECT 'AI' AS source_name, ap.fight_id, ap.picked_fighter_id, f.winner_id, e.date,
  p.odds_decimal
FROM ai_pick ap
JOIN predictions p ON p.id = ap.prediction_id
JOIN fights f ON f.id = ap.fight_id JOIN events e ON e.id = f.event_id
WHERE f.winner_id IS NOT NULL AND (:since IS NULL OR e.date >= :since)
${ORDER_NEWEST}`;

const RESOLVED_SQL = `SELECT COUNT(*) AS n FROM fights f JOIN events e ON e.id = f.event_id
WHERE f.winner_id IS NOT NULL AND (:since IS NULL OR e.date >= :since)`;

interface AggRow {
  source_name: string;
  picks: number;
  correct: number;
  priced: number;
  units: number;
  last_pick: string | null;
}

function buildRow(
  kind: RowKind,
  sourceName: string,
  names: { group: string; label: string },
  agg: { picks: number; correct: number; priced: number; units: number; last_pick: string | null },
  form: string
): LeaderboardRow {
  const { picks, correct, priced } = agg;
  return {
    rank: 0,
    kind,
    source_name: sourceName,
    label: names.label,
    group: names.group,
    picks,
    correct,
    wrong: picks - correct,
    hit_rate: picks ? round(correct / picks, 4) : 0,
    wilson: round(wilsonLower(correct, picks), 4),
    priced,
    units: priced ? round(agg.units, 2) : null,
    roi: priced ? round(agg.units / priced, 4) : null,
    last_pick: agg.last_pick,
    form,
  };
}

async function getLeaderboard(request: Request) {
  const minPicks = intParam(request, "minPicks", { defaultValue: 3, min: 1, max: 1000 });
  if (!minPicks.ok) return minPicks.response;

  const rawSince = new URL(request.url).searchParams.get("since");
  let since: string | null = null;
  if (rawSince !== null && rawSince.trim() !== "") {
    const trimmed = rawSince.trim();
    if (!isCalendarDate(trimmed)) return jsonError(400, "Invalid since (expected YYYY-MM-DD)");
    since = trimmed;
  }

  const db = getDb();
  const params = { since, minPicks: minPicks.value };
  const rangeParams = { since };

  const critics = db.prepare(CRITIC_AGG_SQL).all(params) as AggRow[];
  const criticRows = db.prepare(CRITIC_ROWS_SQL).all(rangeParams) as ScoredRow[];
  const aiRows = db.prepare(AI_ROWS_SQL).all(rangeParams) as (ScoredRow & {
    odds_decimal: number | null;
  })[];
  const resolved = (db.prepare(RESOLVED_SQL).get(rangeParams) as { n: number }).n;

  // Newest-first hit lists per critic, for the form string.
  const hitsBySource = new Map<string, boolean[]>();
  for (const r of criticRows) {
    const list = hitsBySource.get(r.source_name) ?? [];
    list.push(r.picked_fighter_id === r.winner_id);
    hitsBySource.set(r.source_name, list);
  }

  const rows: LeaderboardRow[] = critics.map((c) =>
    buildRow(
      "critic",
      c.source_name,
      splitName(c.source_name),
      { ...c, units: c.units ?? 0 },
      formOf(hitsBySource.get(c.source_name) ?? [])
    )
  );

  // AI: one pick per decided fight.
  if (aiRows.length >= minPicks.value) {
    let correct = 0;
    let priced = 0;
    let units = 0;
    for (const r of aiRows) {
      const hit = r.picked_fighter_id === r.winner_id;
      if (hit) correct++;
      if (r.odds_decimal !== null) {
        priced++;
        units += hit ? r.odds_decimal - 1 : -1;
      }
    }
    rows.push(
      buildRow(
        "ai",
        "AI",
        { group: "AI", label: "AI MODEL" },
        { picks: aiRows.length, correct, priced, units, last_pick: aiRows[0]?.date ?? null },
        formOf(aiRows.map((r) => r.picked_fighter_id === r.winner_id))
      )
    );
  }

  // Consensus: per fight, the side most critics picked; ties are skipped.
  // criticRows is newest first, so fights are met in that order.
  const fights = new Map<number, { winner: number; date: string | null; counts: Map<number, number> }>();
  for (const r of criticRows) {
    let entry = fights.get(r.fight_id);
    if (!entry) {
      entry = { winner: r.winner_id, date: r.date, counts: new Map() };
      fights.set(r.fight_id, entry);
    }
    entry.counts.set(r.picked_fighter_id, (entry.counts.get(r.picked_fighter_id) ?? 0) + 1);
  }
  const consensusHits: boolean[] = [];
  let consensusLast: string | null = null;
  for (const { winner, date, counts } of fights.values()) {
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) continue;
    consensusHits.push(ranked[0][0] === winner);
    if (consensusLast === null) consensusLast = date;
  }
  if (consensusHits.length >= minPicks.value) {
    const correct = consensusHits.filter(Boolean).length;
    rows.push(
      buildRow(
        "consensus",
        "CONSENSUS",
        { group: "CONSENSUS", label: "CRITIC CONSENSUS" },
        { picks: consensusHits.length, correct, priced: 0, units: 0, last_pick: consensusLast },
        formOf(consensusHits)
      )
    );
  }

  rows.sort(
    (a, b) =>
      b.wilson - a.wilson ||
      b.hit_rate - a.hit_rate ||
      b.picks - a.picks ||
      a.source_name.localeCompare(b.source_name)
  );
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });

  const body: LeaderboardResponse = {
    minPicks: minPicks.value,
    since,
    resolvedFights: resolved,
    rows,
  };
  return jsonOk(body);
}

export const GET = withErrorHandling("GET /api/critics/leaderboard", getLeaderboard);
