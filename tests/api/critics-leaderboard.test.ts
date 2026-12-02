import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { openRawDb, setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";

const dbFile = setupSeededDb();

interface Row {
  rank: number;
  kind: "critic" | "ai" | "consensus";
  source_name: string;
  label: string;
  group: string;
  picks: number;
  correct: number;
  wrong: number;
  hit_rate: number;
  wilson: number;
  priced: number;
  units: number | null;
  roi: number | null;
  last_pick: string | null;
  form: string;
}

interface Body {
  minPicks: number;
  since: string | null;
  resolvedFights: number;
  rows: Row[];
}

interface RawPick {
  id: number;
  source_type: string;
  source_name: string;
  fight_id: number;
  picked_fighter_id: number;
  confidence: number;
  reasoning: string | null;
  created_at: string;
  odds_decimal: number | null;
  winner_id: number | null;
  date: string;
  bout_order: number;
}

/** Textbook Wilson lower bound, written independently of the route. */
function wilson(k: number, n: number): number {
  const z = 1.96;
  const p = k / n;
  return (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / (1 + (z * z) / n);
}

interface Tally {
  picks: number;
  correct: number;
  priced: number;
  units: number;
  /** Newest first. */
  hits: boolean[];
}

/**
 * Raw recount in JS: latest critic row per (critic, fight), the best AI row
 * per fight, consensus by strict majority. Only decided fights, optionally
 * from `since` on.
 */
function recount(file: string, since: string | null = null) {
  const raw = openRawDb(file);
  let rows: RawPick[];
  try {
    rows = raw
      .prepare(
        `SELECT p.*, f.winner_id, e.date, f.bout_order
         FROM predictions p JOIN fights f ON f.id = p.fight_id JOIN events e ON e.id = f.event_id`
      )
      .all() as RawPick[];
  } finally {
    raw.close();
  }

  const newestFirst = (a: RawPick, b: RawPick) =>
    a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.bout_order - a.bout_order || b.fight_id - a.fight_id;

  const latest = new Map<string, RawPick>();
  const bestAi = new Map<number, RawPick>();
  for (const r of rows) {
    if (r.source_type === "critic") {
      const key = `${r.source_name}\u0000${r.fight_id}`;
      const cur = latest.get(key);
      if (!cur || r.id > cur.id) latest.set(key, r);
    } else if (r.source_type === "ai") {
      const cur = bestAi.get(r.fight_id);
      const better =
        !cur ||
        r.confidence > cur.confidence ||
        (r.confidence === cur.confidence &&
          ((r.reasoning !== null && cur.reasoning === null) ||
            ((r.reasoning !== null) === (cur.reasoning !== null) &&
              (r.created_at > cur.created_at || (r.created_at === cur.created_at && r.id > cur.id)))));
      if (better) bestAi.set(r.fight_id, r);
    }
  }
  const inRange = (r: RawPick) => r.winner_id !== null && (since === null || r.date >= since);

  const tally = (list: RawPick[]): Tally => {
    const sorted = [...list].sort(newestFirst);
    const t: Tally = { picks: 0, correct: 0, priced: 0, units: 0, hits: [] };
    for (const r of sorted) {
      const hit = r.picked_fighter_id === r.winner_id;
      t.picks++;
      if (hit) t.correct++;
      if (r.odds_decimal !== null) {
        t.priced++;
        t.units += hit ? r.odds_decimal - 1 : -1;
      }
      t.hits.push(hit);
    }
    return t;
  };

  const criticPicks = [...latest.values()].filter(inRange);
  const byCritic = new Map<string, RawPick[]>();
  for (const r of criticPicks) byCritic.set(r.source_name, [...(byCritic.get(r.source_name) ?? []), r]);
  const critics = new Map<string, Tally>();
  for (const [name, list] of byCritic) critics.set(name, tally(list));

  const ai = tally([...bestAi.values()].filter(inRange));

  const byFight = new Map<number, RawPick[]>();
  for (const r of criticPicks) byFight.set(r.fight_id, [...(byFight.get(r.fight_id) ?? []), r]);
  const consensusPicks: RawPick[] = [];
  for (const list of byFight.values()) {
    const counts = new Map<number, number>();
    for (const r of list) counts.set(r.picked_fighter_id, (counts.get(r.picked_fighter_id) ?? 0) + 1);
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    if (sorted.length > 1 && sorted[0][1] === sorted[1][1]) continue;
    consensusPicks.push({ ...list[0], picked_fighter_id: sorted[0][0], odds_decimal: null });
  }
  const consensus = tally(consensusPicks);

  const decided = new Set(rows.filter(inRange).map((r) => r.fight_id));
  return { critics, ai, consensus, decided };
}

function form(t: Tally): string {
  return t.hits
    .slice(0, 10)
    .reverse()
    .map((h) => (h ? "W" : "L"))
    .join("");
}

function expectMatches(row: Row, t: Tally) {
  expect(row.picks).toBe(t.picks);
  expect(row.correct).toBe(t.correct);
  expect(row.wrong).toBe(t.picks - t.correct);
  expect(row.hit_rate).toBeCloseTo(t.correct / t.picks, 4);
  expect(row.wilson).toBeCloseTo(wilson(t.correct, t.picks), 3);
  expect(row.priced).toBe(t.priced);
  if (t.priced === 0) {
    expect(row.units).toBeNull();
    expect(row.roi).toBeNull();
  } else {
    expect(row.units).toBeCloseTo(t.units, 2);
    expect(row.roi).toBeCloseTo(t.units / t.priced, 3);
  }
  expect(row.form).toBe(form(t));
}

async function getLeaderboard(query = "") {
  const { GET } = await import("@/app/api/critics/leaderboard/route");
  return callRoute<Body>(GET, `/api/critics/leaderboard${query}`);
}

function checkAgainstRecount(body: Body, expected: ReturnType<typeof recount>, minPicks: number) {
  expect(body.resolvedFights).toBe(expected.decided.size);

  const criticRows = body.rows.filter((r) => r.kind === "critic");
  const qualifying = [...expected.critics.entries()].filter(([, t]) => t.picks >= minPicks);
  expect(criticRows.map((r) => r.source_name).sort()).toEqual(qualifying.map(([n]) => n).sort());
  for (const row of criticRows) expectMatches(row, expected.critics.get(row.source_name)!);

  const aiRow = body.rows.find((r) => r.kind === "ai");
  if (expected.ai.picks >= minPicks) expectMatches(aiRow!, expected.ai);
  else expect(aiRow).toBeUndefined();

  const consensusRow = body.rows.find((r) => r.kind === "consensus");
  if (expected.consensus.picks >= minPicks) expectMatches(consensusRow!, expected.consensus);
  else expect(consensusRow).toBeUndefined();

  // Ranked 1..n by Wilson lower bound, best first.
  body.rows.forEach((r, i) => expect(r.rank).toBe(i + 1));
  for (let i = 1; i < body.rows.length; i++) {
    expect(body.rows[i - 1].wilson).toBeGreaterThanOrEqual(body.rows[i].wilson);
  }
}

describe("GET /api/critics/leaderboard", () => {
  it("matches a raw recount of the seeded picks", async () => {
    const res = await getLeaderboard();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.body.minPicks).toBe(3);
    expect(res.body.since).toBeNull();

    const expected = recount(dbFile());
    expect(expected.decided.size).toBeGreaterThan(0);
    expect(expected.critics.size).toBeGreaterThan(0);
    checkAgainstRecount(res.body, expected, 3);
    expect(res.body.rows.some((r) => r.kind === "ai")).toBe(true);
    expect(res.body.rows.some((r) => r.kind === "consensus")).toBe(true);
  });

  it("splits group and label on the first colon", async () => {
    const res = await getLeaderboard("?minPicks=1");
    for (const row of res.body.rows.filter((r) => r.kind === "critic")) {
      const i = row.source_name.indexOf(":");
      if (i > 0) {
        expect(row.group).toBe(row.source_name.slice(0, i).trim());
        expect(row.label).toBe(row.source_name.slice(i + 1).trim());
      } else {
        expect(row.group).toBe(row.source_name);
        expect(row.label).toBe(row.source_name);
      }
    }
    expect(res.body.rows.find((r) => r.source_name === "BetDemo: sharpwolf")?.group).toBe("BetDemo");
  });

  it("filters by since and minPicks", async () => {
    const since = "2026-11-15";
    const res = await getLeaderboard(`?since=${since}&minPicks=5`);
    expect(res.status).toBe(200);
    expect(res.body.since).toBe(since);
    expect(res.body.minPicks).toBe(5);
    const expected = recount(dbFile(), since);
    expect(expected.decided.size).toBeLessThan(recount(dbFile()).decided.size);
    checkAgainstRecount(res.body, expected, 5);
    for (const row of res.body.rows) expect(row.last_pick! >= since).toBe(true);
  });

  it("drops everyone below minPicks", async () => {
    const res = await getLeaderboard("?minPicks=1000");
    expect(res.status).toBe(200);
    expect(res.body.rows).toEqual([]);
  });

  it("uses each critic's latest pick for a fight", async () => {
    const file = dbFile();
    const db = new Database(file);
    try {
      const fight = db
        .prepare(
          `SELECT f.id, f.fighter_a_id, f.fighter_b_id, f.winner_id FROM fights f
           WHERE f.winner_id IS NOT NULL ORDER BY f.id LIMIT 1`
        )
        .get() as { id: number; fighter_a_id: number; fighter_b_id: number; winner_id: number };
      const pick = db
        .prepare(
          `SELECT * FROM predictions WHERE source_type = 'critic' AND source_name = 'BetDemo: sharpwolf' AND fight_id = ?`
        )
        .get(fight.id) as { picked_fighter_id: number } | undefined;
      expect(pick).toBeDefined();
      const flipped = pick!.picked_fighter_id === fight.fighter_a_id ? fight.fighter_b_id : fight.fighter_a_id;
      db.prepare(
        `INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id, confidence, odds_decimal)
         VALUES (?, 'critic', 'BetDemo: sharpwolf', ?, 0.6, 2.4)`
      ).run(fight.id, flipped);
    } finally {
      db.close();
    }
    const res = await getLeaderboard();
    checkAgainstRecount(res.body, recount(file), 3);
  });

  it.each([
    ["minPicks=0", "minPicks"],
    ["minPicks=1001", "minPicks"],
    ["minPicks=-3", "minPicks"],
    ["minPicks=2.5", "minPicks"],
    ["minPicks=abc", "minPicks"],
    ["since=2026-02-31", "since"],
    ["since=2026-13-01", "since"],
    ["since=yesterday", "since"],
    ["since=2026-1-5", "since"],
    ["since=2026-11-15T00:00", "since"],
  ])("rejects %s with 400", async (query, param) => {
    const res = await getLeaderboard(`?${query}`);
    expect(res.status).toBe(400);
    expect((res.body as unknown as { error: string }).error).toContain(param);
  });

  it("accepts the bounds and an empty since", async () => {
    expect((await getLeaderboard("?minPicks=1")).status).toBe(200);
    expect((await getLeaderboard("?minPicks=1000")).status).toBe(200);
    const res = await getLeaderboard("?since=");
    expect(res.status).toBe(200);
    expect(res.body.since).toBeNull();
  });
});
