import { describe, expect, it } from "vitest";
import type { AccuracyDetail } from "@/lib/accuracy";
import { openRawDb, setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";

const dbFile = setupSeededDb();

interface AiRow {
  id: number;
  fight_id: number;
  picked_fighter_id: number;
  confidence: number;
  reasoning: string | null;
  created_at: string;
  method_of_victory: string | null;
  winner_id: number;
  result_method: string | null;
  fighter_a_id: number;
  fighter_b_id: number;
  card_position: string;
  event_id: number;
  event_date: string;
}

/**
 * Independent pick: for every decided fight, take the AI prediction with
 * the highest confidence (ties: non-null reasoning, latest created_at, then
 * highest id). Done in JS over raw rows so it does not share SQL with the
 * route.
 */
function aiPicks(file: string): AiRow[] {
  const raw = openRawDb(file);
  try {
    const rows = raw
      .prepare(
        `SELECT p.id, p.fight_id, p.picked_fighter_id, p.confidence, p.reasoning, p.created_at,
                p.method_of_victory, f.winner_id, f.result_method, f.fighter_a_id, f.fighter_b_id,
                f.card_position, f.event_id, e.date AS event_date
         FROM predictions p JOIN fights f ON f.id = p.fight_id JOIN events e ON e.id = f.event_id
         WHERE p.source_type = 'ai' AND f.winner_id IS NOT NULL`
      )
      .all() as AiRow[];
    const best = new Map<number, AiRow>();
    const better = (a: AiRow, b: AiRow) => {
      if (a.confidence !== b.confidence) return a.confidence > b.confidence;
      const ar = a.reasoning !== null ? 1 : 0;
      const br = b.reasoning !== null ? 1 : 0;
      if (ar !== br) return ar > br;
      if (a.created_at !== b.created_at) return a.created_at > b.created_at;
      return a.id > b.id;
    };
    for (const r of rows) {
      const cur = best.get(r.fight_id);
      if (!cur || better(r, cur)) best.set(r.fight_id, r);
    }
    return [...best.values()];
  } finally {
    raw.close();
  }
}

function recount(file: string) {
  const picks = aiPicks(file);
  const correct = picks.filter((p) => p.picked_fighter_id === p.winner_id).length;
  return { correct, total: picks.length };
}

const meanSq = (xs: { p: number; hit: boolean }[]) =>
  xs.reduce((s, x) => s + (x.p - (x.hit ? 1 : 0)) ** 2, 0) / xs.length;

async function getDetail() {
  const { GET } = await import("@/app/api/accuracy/route");
  const res = await callRoute<AccuracyDetail>(GET, "/api/accuracy?detail=1");
  expect(res.status).toBe(200);
  return res.body;
}

describe("GET /api/accuracy", () => {
  it("matches a raw recount of one AI pick per decided fight", async () => {
    const { GET } = await import("@/app/api/accuracy/route");
    const res = await callRoute<{ accuracy: number | null; correct: number; total: number }>(GET, "/api/accuracy");
    expect(res.status).toBe(200);

    const expected = recount(dbFile());
    expect(expected.total).toBeGreaterThan(0); // the seed resolves past fights
    expect(res.body.total).toBe(expected.total);
    expect(res.body.correct).toBe(expected.correct);
    expect(res.body.accuracy).toBe(Math.round((expected.correct / expected.total) * 100));
  });

  it("keeps the original response shape without ?detail", async () => {
    const { GET } = await import("@/app/api/accuracy/route");
    for (const url of ["/api/accuracy", "/api/accuracy?detail=0", "/api/accuracy?detail="]) {
      const res = await callRoute<Record<string, unknown>>(GET, url);
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(["accuracy", "correct", "total"]);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("rejects an unknown detail value", async () => {
    const { GET } = await import("@/app/api/accuracy/route");
    const res = await callRoute<{ error: string }>(GET, "/api/accuracy?detail=yes");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/detail/);
  });
});

describe("GET /api/accuracy?detail=1", () => {
  it("is a superset of the summary with the same numbers", async () => {
    const d = await getDetail();
    const expected = recount(dbFile());
    expect(d.total).toBe(expected.total);
    expect(d.correct).toBe(expected.correct);
    expect(d.accuracy).toBe(Math.round((expected.correct / expected.total) * 100));
    for (const key of [
      "brier",
      "logLoss",
      "calibration",
      "byCardPosition",
      "byWeightClass",
      "method",
      "baselines",
      "byEvent",
    ]) {
      expect(d).toHaveProperty(key);
    }
  });

  it("calibration bucket counts sum to the total", async () => {
    const d = await getDetail();
    expect(d.calibration).toHaveLength(6);
    expect(d.calibration.reduce((s, b) => s + b.n, 0)).toBe(d.total);
    for (const b of d.calibration) {
      if (b.n === 0) {
        expect(b.predicted_avg).toBeNull();
        expect(b.hit_rate).toBeNull();
      } else {
        expect(b.predicted_avg!).toBeGreaterThanOrEqual(Math.min(b.lo, 0));
        expect(b.hit_rate!).toBeGreaterThanOrEqual(0);
        expect(b.hit_rate!).toBeLessThanOrEqual(1);
      }
    }
  });

  it("Brier matches an independent recount", async () => {
    const d = await getDetail();
    const picks = aiPicks(dbFile()).map((r) => ({ p: r.confidence, hit: r.picked_fighter_id === r.winner_id }));
    expect(d.brier).toBeCloseTo(meanSq(picks), 4);
    expect(d.logLoss).toBeGreaterThan(0);
  });

  it("groups by card position and event cover every pick once", async () => {
    const d = await getDetail();
    expect(d.byCardPosition.reduce((s, g) => s + g.n, 0)).toBe(d.total);
    expect(d.byCardPosition.reduce((s, g) => s + g.correct, 0)).toBe(d.correct);
    expect(d.byWeightClass.reduce((s, g) => s + g.n, 0)).toBe(d.total);
    expect(d.byEvent.reduce((s, g) => s + g.n, 0)).toBe(d.total);
    // Demo seed: events 4 and 5 are past, 10 fights each, newest first.
    expect(d.byEvent.map((e) => e.eventId)).toEqual([4, 5]);
    expect(d.byEvent.every((e) => e.n === 10)).toBe(true);
    // Title bouts fold into their division.
    expect(d.byWeightClass.some((g) => /title|bout/i.test(g.key))).toBe(false);
  });

  it("method accuracy counts right winner and right method", async () => {
    const d = await getDetail();
    const norm = (m: string | null) => {
      if (!m) return null;
      const s = m.toLowerCase();
      if (s.startsWith("ko") || s.startsWith("tko")) return "ko";
      if (s.startsWith("sub")) return "sub";
      if (s.startsWith("dec")) return "dec";
      return s;
    };
    const picks = aiPicks(dbFile()).filter((r) => norm(r.method_of_victory) && norm(r.result_method));
    const correct = picks.filter(
      (r) => r.picked_fighter_id === r.winner_id && norm(r.method_of_victory) === norm(r.result_method)
    ).length;
    expect(picks.length).toBeGreaterThan(0); // seed sets result_method on past fights
    expect(d.method).toEqual({ n: picks.length, correct });
  });

  it("critic consensus baseline: majority per fight, ties excluded", async () => {
    const d = await getDetail();
    const raw = openRawDb(dbFile());
    try {
      const crit = raw
        .prepare(
          `SELECT id, source_name, fight_id, picked_fighter_id FROM predictions WHERE source_type = 'critic'`
        )
        .all() as { id: number; source_name: string; fight_id: number; picked_fighter_id: number }[];
      const latest = new Map<string, (typeof crit)[number]>();
      for (const c of crit) {
        const k = `${c.source_name}|${c.fight_id}`;
        const cur = latest.get(k);
        if (!cur || c.id > cur.id) latest.set(k, c);
      }
      let n = 0;
      let correct = 0;
      let aiCorrect = 0;
      const sq: { p: number; hit: boolean }[] = [];
      for (const ai of aiPicks(dbFile())) {
        const votes = new Map<number, number>();
        for (const c of latest.values()) {
          if (c.fight_id !== ai.fight_id) continue;
          if (c.picked_fighter_id !== ai.fighter_a_id && c.picked_fighter_id !== ai.fighter_b_id) continue;
          votes.set(c.picked_fighter_id, (votes.get(c.picked_fighter_id) ?? 0) + 1);
        }
        const sides = [...votes.entries()].sort((a, b) => b[1] - a[1]);
        if (sides.length === 0) continue;
        if (sides.length > 1 && sides[0][1] === sides[1][1]) continue;
        const total = sides.reduce((s, x) => s + x[1], 0);
        const hit = sides[0][0] === ai.winner_id;
        n++;
        if (hit) correct++;
        if (ai.picked_fighter_id === ai.winner_id) aiCorrect++;
        sq.push({ p: sides[0][1] / total, hit });
      }
      const b = d.baselines.criticConsensus;
      expect(n).toBeGreaterThan(0);
      expect(b.n).toBe(n);
      expect(b.correct).toBe(correct);
      expect(b.aiCorrect).toBe(aiCorrect);
      expect(b.brier).toBeCloseTo(meanSq(sq), 4);
      expect(d.baselines.coinflipBrier).toBe(0.25);
    } finally {
      raw.close();
    }
  });

  it("market favourite baseline: shorter latest moneyline before 22:00 UTC on event day", async () => {
    const d = await getDetail();
    const raw = openRawDb(dbFile());
    try {
      const snaps = raw
        .prepare(
          `SELECT id, fight_id, selection, odds_decimal, captured_at FROM odds_snapshots WHERE market = 'moneyline'`
        )
        .all() as { id: number; fight_id: number; selection: string; odds_decimal: number; captured_at: string }[];
      const closing = (fightId: number, fighterId: number, cutoff: string) => {
        let best: (typeof snaps)[number] | null = null;
        for (const s of snaps) {
          if (s.fight_id !== fightId || s.selection !== `ml:${fighterId}` || !(s.captured_at < cutoff)) continue;
          if (!best || s.captured_at > best.captured_at || (s.captured_at === best.captured_at && s.id > best.id))
            best = s;
        }
        return best?.odds_decimal ?? null;
      };
      let n = 0;
      let correct = 0;
      const sq: { p: number; hit: boolean }[] = [];
      for (const ai of aiPicks(dbFile())) {
        const cutoff = `${ai.event_date} 22:00:00`;
        const a = closing(ai.fight_id, ai.fighter_a_id, cutoff);
        const b = closing(ai.fight_id, ai.fighter_b_id, cutoff);
        if (a === null || b === null || a === b) continue;
        const fav = a < b ? ai.fighter_a_id : ai.fighter_b_id;
        const p = (1 / Math.min(a, b)) / (1 / a + 1 / b);
        const hit = fav === ai.winner_id;
        n++;
        if (hit) correct++;
        sq.push({ p, hit });
      }
      const m = d.baselines.marketFavourite;
      expect(n).toBeGreaterThan(0); // the seed prices every past fight
      expect(m.n).toBe(n);
      expect(m.correct).toBe(correct);
      expect(m.brier).toBeCloseTo(meanSq(sq), 4);
      expect(m.accuracy).toBe(Math.round((correct / n) * 100));
    } finally {
      raw.close();
    }
  });
});
