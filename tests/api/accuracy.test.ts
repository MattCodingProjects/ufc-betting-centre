import { describe, expect, it } from "vitest";
import { openRawDb, setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";

const dbFile = setupSeededDb();

/**
 * Independent recount: for every decided fight, take the AI prediction with
 * the highest confidence (ties: non-null reasoning, latest created_at, then
 * highest id) and compare its pick with the winner. Done in JS over raw rows
 * so it does not share SQL with the route.
 */
function recount(file: string) {
  const raw = openRawDb(file);
  try {
    const rows = raw
      .prepare(
        `SELECT p.id, p.fight_id, p.picked_fighter_id, p.confidence, p.reasoning, p.created_at, f.winner_id
         FROM predictions p JOIN fights f ON f.id = p.fight_id
         WHERE p.source_type = 'ai' AND f.winner_id IS NOT NULL`
      )
      .all() as {
      id: number;
      fight_id: number;
      picked_fighter_id: number;
      confidence: number;
      reasoning: string | null;
      created_at: string;
      winner_id: number;
    }[];
    const best = new Map<number, (typeof rows)[number]>();
    const better = (a: (typeof rows)[number], b: (typeof rows)[number]) => {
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
    const picks = [...best.values()];
    const correct = picks.filter((p) => p.picked_fighter_id === p.winner_id).length;
    return { correct, total: picks.length };
  } finally {
    raw.close();
  }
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
});
