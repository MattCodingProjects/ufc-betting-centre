import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  AI_PICK_CTE,
  AI_PICK_SQL,
  CALIBRATION_EDGES,
  brier,
  bucketize,
  clampProb,
  logLoss,
  round,
  type ScoredPick,
} from "./accuracy";

// Worked by hand: (0.8 - 1)^2 = 0.04, (0.6 - 0)^2 = 0.36, (0.7 - 1)^2 = 0.09.
// Sum 0.49, mean 0.49 / 3 = 0.163333...
const THREE: ScoredPick[] = [
  { p: 0.8, hit: true },
  { p: 0.6, hit: false },
  { p: 0.7, hit: true },
];

describe("brier", () => {
  it("matches a hand computed 3-row fixture", () => {
    expect(brier(THREE)).toBeCloseTo(0.49 / 3, 12);
  });

  it("is 0.25 for coin flips and null when empty", () => {
    expect(brier([{ p: 0.5, hit: true }, { p: 0.5, hit: false }])).toBe(0.25);
    expect(brier([])).toBeNull();
  });
});

describe("logLoss", () => {
  it("matches a hand computed 3-row fixture", () => {
    // -(ln 0.8 + ln 0.4 + ln 0.7) / 3 = (0.22314 + 0.91629 + 0.35667) / 3 = 0.49870
    const expected = -(Math.log(0.8) + Math.log(0.4) + Math.log(0.7)) / 3;
    expect(logLoss(THREE)).toBeCloseTo(expected, 12);
    expect(logLoss(THREE)).toBeCloseTo(0.4987, 4);
  });

  it("stays finite for a certain miss and is null when empty", () => {
    const v = logLoss([{ p: 1, hit: false }]);
    expect(v).not.toBeNull();
    expect(Number.isFinite(v!)).toBe(true);
    expect(v!).toBeCloseTo(-Math.log(1e-6), 6);
    expect(logLoss([])).toBeNull();
  });

  it("is ln 2 for a coin flip", () => {
    expect(logLoss([{ p: 0.5, hit: true }])).toBeCloseTo(Math.LN2, 12);
  });
});

describe("clampProb", () => {
  it("clamps into [eps, 1 - eps] and maps non-finite to 0.5", () => {
    expect(clampProb(0)).toBe(1e-6);
    expect(clampProb(1)).toBe(1 - 1e-6);
    expect(clampProb(0.3)).toBe(0.3);
    expect(clampProb(Number.NaN)).toBe(0.5);
  });
});

describe("bucketize", () => {
  it("uses the six plan buckets, half open except the last", () => {
    const b = bucketize([]);
    expect(b.map((x) => [x.lo, x.hi])).toEqual([
      [0.5, 0.55],
      [0.55, 0.6],
      [0.6, 0.65],
      [0.65, 0.7],
      [0.7, 0.8],
      [0.8, 1],
    ]);
    expect(b.every((x) => x.n === 0 && x.predicted_avg === null && x.hit_rate === null)).toBe(true);
  });

  it("places edge values and out of range values in exactly one bucket", () => {
    const ps = [0.5, 0.549, 0.55, 0.6, 0.65, 0.7, 0.79, 0.8, 1, 0.3, 1.2];
    const b = bucketize(ps.map((p) => ({ p, hit: true })));
    expect(b.map((x) => x.n)).toEqual([3, 1, 1, 1, 2, 3]);
    expect(b.reduce((s, x) => s + x.n, 0)).toBe(ps.length);
  });

  it("counts sum to the total for random input and averages are right", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const picks: ScoredPick[] = Array.from({ length: 500 }, () => ({ p: 0.4 + rand() * 0.65, hit: rand() < 0.6 }));
    const b = bucketize(picks);
    expect(b).toHaveLength(CALIBRATION_EDGES.length - 1);
    expect(b.reduce((s, x) => s + x.n, 0)).toBe(picks.length);

    const two = bucketize([
      { p: 0.71, hit: true },
      { p: 0.75, hit: false },
    ]);
    expect(two[4].n).toBe(2);
    expect(two[4].predicted_avg).toBeCloseTo(0.73, 12);
    expect(two[4].hit_rate).toBe(0.5);
  });
});

describe("round", () => {
  it("rounds and passes null through", () => {
    expect(round(0.123456)).toBe(0.1235);
    expect(round(0.5, 1)).toBe(0.5);
    expect(round(null)).toBeNull();
    expect(round(Number.NaN)).toBeNull();
  });
});

describe("AI_PICK_SQL", () => {
  function db() {
    const d = new Database(":memory:");
    d.exec(`CREATE TABLE predictions (
      id INTEGER PRIMARY KEY, fight_id INTEGER, source_type TEXT, source_name TEXT,
      picked_fighter_id INTEGER, confidence REAL, method_of_victory TEXT,
      reasoning TEXT, created_at TEXT)`);
    const ins = d.prepare(
      `INSERT INTO predictions VALUES (?, ?, ?, 'x', ?, ?, NULL, ?, ?)`
    );
    // fight 1: highest confidence wins
    ins.run(1, 1, "ai", 10, 0.7, null, "2026-01-01 00:00:00");
    ins.run(2, 1, "ai", 11, 0.3, "r", "2026-01-02 00:00:00");
    // fight 2: tie on confidence, reasoning wins
    ins.run(3, 2, "ai", 20, 0.5, null, "2026-01-03 00:00:00");
    ins.run(4, 2, "ai", 21, 0.5, "r", "2026-01-01 00:00:00");
    // fight 3: tie on confidence and reasoning, latest created_at wins
    ins.run(5, 3, "ai", 30, 0.6, "r", "2026-01-02 00:00:00");
    ins.run(6, 3, "ai", 31, 0.6, "r", "2026-01-01 00:00:00");
    // fight 4: full tie, highest id wins
    ins.run(7, 4, "ai", 40, 0.6, "r", "2026-01-01 00:00:00");
    ins.run(8, 4, "ai", 41, 0.6, "r", "2026-01-01 00:00:00");
    // fight 5: critics only, no AI pick
    ins.run(9, 5, "critic", 50, 0.9, "r", "2026-01-01 00:00:00");
    return d;
  }

  it("keeps one AI row per fight with the documented tie breaks", () => {
    const d = db();
    try {
      const rows = d.prepare(`${AI_PICK_SQL} ORDER BY fight_id`).all() as {
        fight_id: number;
        prediction_id: number;
        picked_fighter_id: number;
      }[];
      expect(rows.map((r) => [r.fight_id, r.prediction_id, r.picked_fighter_id])).toEqual([
        [1, 1, 10],
        [2, 4, 21],
        [3, 5, 30],
        [4, 8, 41],
      ]);
    } finally {
      d.close();
    }
  });

  it("works as a CTE named ai_pick", () => {
    const d = db();
    try {
      const n = d.prepare(`WITH ${AI_PICK_CTE} SELECT COUNT(*) AS n FROM ai_pick`).get() as { n: number };
      expect(n.n).toBe(4);
    } finally {
      d.close();
    }
  });
});
