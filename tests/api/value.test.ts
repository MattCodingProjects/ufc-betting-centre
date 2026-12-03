import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";
import { assess, edgeTier, isValueSpot } from "@/lib/odds";
import type { ValueResponse } from "@/app/api/value/route";

const dbFile = setupSeededDb();

async function getValue(query = "") {
  const { GET } = await import("@/app/api/value/route");
  return callRoute<ValueResponse>(GET, `/api/value${query}`);
}

function writeDb<T>(fn: (db: Database.Database) => T): T {
  const db = new Database(dbFile());
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

describe("GET /api/value validation", () => {
  it("defaults to 5 spots and is never cached", async () => {
    const res = await getValue();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.body.spots.length).toBe(5);
    expect(res.body.total).toBeGreaterThan(5);
  });

  it.each(["0", "-1", "501", "abc", "1.5", "5x"])("rejects limit=%s", async (limit) => {
    const res = await getValue(`?limit=${encodeURIComponent(limit)}`);
    expect(res.status).toBe(400);
    expect((res.body as unknown as { error: string }).error).toMatch(/limit/);
  });

  it("honours a valid limit", async () => {
    expect((await getValue("?limit=1")).body.spots.length).toBe(1);
    const res = await getValue("?limit=50");
    expect(res.body.spots.length).toBe(Math.min(50, res.body.total));
    const all = await getValue("?limit=500");
    expect(all.status).toBe(200);
    expect(all.body.spots.length).toBe(all.body.total);
  });
});

describe("GET /api/value ranking", () => {
  it("ranks positive-EV spots by EV, ties by edge, with the shared odds maths", async () => {
    const { body } = await getValue("?limit=50");
    expect(body.spots.length).toBeGreaterThan(1);
    for (let i = 1; i < body.spots.length; i++) {
      const prev = body.spots[i - 1];
      const cur = body.spots[i];
      expect(prev.ev > cur.ev || (prev.ev === cur.ev && prev.edge >= cur.edge)).toBe(true);
    }
    for (const s of body.spots) {
      expect(s.ev).toBeGreaterThan(0);
      const quote = { odds: s.price, source: s.source, book: s.book, capturedAt: s.capturedAt };
      const opposing = s.selection.startsWith("ml:") ? s.opposing : undefined;
      const a = assess(s.modelProb, quote, { bankroll: 0, kellyFraction: 0, maxStakePct: 0 }, opposing);
      expect(a).not.toBeNull();
      expect(s.fairProb).toBeCloseTo(a!.pMarket, 12);
      expect(s.devigged).toBe(a!.devigged);
      expect(s.edge).toBeCloseTo(a!.edge!, 12);
      expect(s.ev).toBeCloseTo(a!.ev!, 12);
      expect(s.evPer100).toBeCloseTo(a!.ev! * 100, 2);
      expect(s.opposingPrice).toBe(s.opposing?.odds ?? null);
      if (s.kind === "bet" && !s.selection.startsWith("ml:")) {
        expect(s.opposingPrice).toBeNull();
        expect(s.devigged).toBe(false);
        expect(s.selection.startsWith("bet:")).toBe(true);
      } else {
        expect(s.selection).toBe(`ml:${s.fighterId}`);
      }
      expect(s.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    }
    expect(body.spots.some((s) => s.kind === "bet")).toBe(true);
    expect(body.spots.some((s) => s.kind === "moneyline")).toBe(true);
  });

  it("covers only current cards and leaves out unanalysed fights", async () => {
    const { body } = await getValue("?limit=50");
    const eventIds = new Set(body.spots.map((s) => s.eventId));
    expect(eventIds.has(4)).toBe(false);
    expect(eventIds.has(5)).toBe(false);
    // Event 3 has no AI analysis, so no model probabilities.
    expect(eventIds.has(3)).toBe(false);
    expect(body.eventCounts["3"]).toBe(0);
    expect(body.eventCounts["4"]).toBeUndefined();
    expect(Object.keys(body.eventCounts).sort()).toEqual(["1", "2", "3"]);
  });

  it("counts positive-EV spots whose edge shows as +2 points or more", async () => {
    const { body } = await getValue("?limit=500");
    expect(body.spots.length).toBe(body.total);
    expect(body.eventCounts["1"]).toBeGreaterThan(0);
    // Value spots have positive EV, so every one of them is in the full list.
    for (const id of Object.keys(body.eventCounts)) {
      const counted = body.spots.filter((s) => String(s.eventId) === id && isValueSpot(s.edge, s.ev)).length;
      expect(body.eventCounts[id]).toBe(counted);
    }
    for (const s of body.spots) {
      if (edgeTier(s.edge) === "positive") expect(isValueSpot(s.edge, s.ev)).toBe(true);
    }
  });

  it("never counts or lists a side with EV not positive, whatever prices are typed (QA bug 1)", async () => {
    const before = await getValue("?limit=500");
    const fight = writeDb((db) =>
      db.prepare("SELECT id, fighter_a_id, fighter_b_id FROM fights WHERE id = 1").get()
    ) as { id: number; fighter_a_id: number; fighter_b_id: number };
    // Northcott (b) typed at +150 against Halvorsen's DemoBook -588.
    const { POST, DELETE } = await import("@/app/api/odds/route");
    const posted = await callRoute<{ id: number }>(POST, "/api/odds", {}, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fightId: 1, market: "moneyline", fighterId: fight.fighter_b_id, odds: "+150" }),
    });
    expect(posted.status).toBe(201);
    try {
      const after = await getValue("?limit=500");
      const halvorsen = after.body.spots.find((s) => s.fightId === 1 && s.selection === `ml:${fight.fighter_a_id}`);
      expect(halvorsen).toBeUndefined();
      expect(after.body.eventCounts["1"]).toBeLessThanOrEqual(before.body.eventCounts["1"]);
      for (const s of after.body.spots) {
        expect(s.ev).toBeGreaterThan(0);
        if (s.fightId === 1 && s.kind === "moneyline") expect(s.devigged).toBe(false);
      }
    } finally {
      const removed = await callRoute(DELETE, `/api/odds?id=${posted.body.id}`, {}, { method: "DELETE" });
      expect(removed.status).toBe(200);
    }
  });

  it("counts a fighter's moneyline once, keeping the de-vigged ml spot over a recommended moneyline bet", async () => {
    const { parsePick } = await import("@/lib/parlay");
    const sidesOf = (fightId: number) =>
      writeDb((db) =>
        db
          .prepare(
            `SELECT f.fighter_a_id AS fighterAId, fa.name AS fighterAName, f.fighter_b_id AS fighterBId, fb.name AS fighterBName
             FROM fights f JOIN fighters fa ON fa.id = f.fighter_a_id JOIN fighters fb ON fb.id = f.fighter_b_id
             WHERE f.id = ?`
          )
          .get(fightId)
      ) as { fighterAId: number; fighterAName: string; fighterBId: number; fighterBName: string };
    const mlFighter = (s: ValueResponse["spots"][number]) => {
      if (s.kind === "moneyline") return s.fighterId;
      const pick = parsePick({ label: s.label }, sidesOf(s.fightId));
      return pick?.kind === "moneyline" ? pick.fighterId : null;
    };

    const before = await getValue("?limit=50");
    const seen = new Set<string>();
    for (const s of before.body.spots) {
      const fighter = mlFighter(s);
      if (fighter === null) continue;
      const key = `${s.fightId}|${fighter}`;
      expect(seen.has(key), `duplicate moneyline for fighter ${fighter} on fight ${s.fightId}`).toBe(false);
      seen.add(key);
    }

    // Removing every recommended moneyline bet that shadows a priced ml side
    // must change neither the counts nor the total.
    const shadowed = writeDb((db) =>
      db
        .prepare(
          `SELECT rb.* FROM recommended_bets rb JOIN fights f ON f.id = rb.fight_id
           JOIN fighters fa ON fa.id = f.fighter_a_id JOIN fighters fb ON fb.id = f.fighter_b_id
           WHERE rb.pick IN (fa.name || ' to win', fb.name || ' to win')`
        )
        .all()
    ) as Record<string, unknown>[];
    expect(shadowed.length).toBeGreaterThan(0);
    writeDb((db) => {
      for (const row of shadowed) db.prepare("DELETE FROM recommended_bets WHERE id = ?").run(row.id);
    });
    try {
      const after = await getValue("?limit=50");
      expect(after.body.eventCounts).toEqual(before.body.eventCounts);
      expect(after.body.total).toBe(before.body.total);
    } finally {
      writeDb((db) => {
        for (const row of shadowed) {
          const cols = Object.keys(row);
          db.prepare(`INSERT INTO recommended_bets (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(
            ...cols.map((c) => row[c])
          );
        }
      });
    }
  });

  it("leaves out settled fights", async () => {
    const before = await getValue("?limit=50");
    const target = before.body.spots[0];
    writeDb((db) =>
      db.prepare("UPDATE fights SET result_method = 'Decision' WHERE id = ?").run(target.fightId)
    );
    try {
      const after = await getValue("?limit=50");
      expect(after.body.spots.some((s) => s.fightId === target.fightId)).toBe(false);
      expect(after.body.total).toBeLessThan(before.body.total);
    } finally {
      writeDb((db) => db.prepare("UPDATE fights SET result_method = NULL WHERE id = ?").run(target.fightId));
    }
  });

  it("leaves out spots whose model probability is missing", async () => {
    const before = await getValue("?limit=50");
    const ml = before.body.spots.find((s) => s.kind === "moneyline")!;
    const saved = writeDb((db) => {
      const rows = db
        .prepare("SELECT * FROM predictions WHERE fight_id = ? AND source_type = 'ai' AND picked_fighter_id = ?")
        .all(ml.fightId, ml.fighterId) as Record<string, unknown>[];
      db.prepare("DELETE FROM predictions WHERE fight_id = ? AND source_type = 'ai' AND picked_fighter_id = ?").run(
        ml.fightId,
        ml.fighterId
      );
      return rows;
    });
    try {
      const after = await getValue("?limit=50");
      expect(
        after.body.spots.some((s) => s.kind === "moneyline" && s.selection === ml.selection && s.fightId === ml.fightId)
      ).toBe(false);
    } finally {
      writeDb((db) => {
        for (const row of saved) {
          const cols = Object.keys(row);
          db.prepare(`INSERT INTO predictions (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(
            ...cols.map((c) => row[c])
          );
        }
      });
    }
  });

  it("a new price POSTed to /api/odds changes the board ranking", async () => {
    const before = await getValue();
    const top = before.body.spots[0];
    // Pick an analysed favourite on event 2 that is not on the board yet.
    const candidate = writeDb((db) =>
      db
        .prepare(
          `SELECT f.id AS fight_id, p.picked_fighter_id AS fighter_id, p.confidence
           FROM fights f JOIN predictions p ON p.fight_id = f.id AND p.source_type = 'ai'
           WHERE f.event_id = 2 ORDER BY p.confidence DESC, f.id LIMIT 1`
        )
        .get()
    ) as { fight_id: number; fighter_id: number; confidence: number };
    expect(before.body.spots.some((s) => s.selection === `ml:${candidate.fighter_id}` && s.fightId === candidate.fight_id)).toBe(false);

    // A long price on the favourite: EV = p * 20 - 1, far above the current top.
    const { POST } = await import("@/app/api/odds/route");
    const posted = await callRoute(POST, "/api/odds", {}, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fightId: candidate.fight_id, market: "moneyline", fighterId: candidate.fighter_id, odds: 20 }),
    });
    expect(posted.status).toBe(201);
    expect(candidate.confidence * 20 - 1).toBeGreaterThan(top.ev);

    const after = await getValue();
    expect(after.body.spots[0].fightId).toBe(candidate.fight_id);
    expect(after.body.spots[0].selection).toBe(`ml:${candidate.fighter_id}`);
    expect(after.body.spots[0].price).toBe(20);
    expect(after.body.spots[0].source).toBe("manual");
    expect(after.body.spots[1].selection).toBe(top.selection);
    expect(after.body.spots[1].fightId).toBe(top.fightId);
  });

  it("prices a recommended 'X to win' from X's moneyline when the AI has no probability for X", async () => {
    // Find a recommended "X to win" bet on a current fight whose ml:X is priced.
    const row = writeDb((db) =>
      db
        .prepare(
          `SELECT rb.fight_id, rb.pick, rb.confidence, f.fighter_a_id, f.fighter_b_id,
                  CASE WHEN rb.pick = fa.name || ' to win' THEN f.fighter_a_id ELSE f.fighter_b_id END AS fighter_id
           FROM recommended_bets rb JOIN fights f ON f.id = rb.fight_id
           JOIN fighters fa ON fa.id = f.fighter_a_id JOIN fighters fb ON fb.id = f.fighter_b_id
           WHERE rb.pick IN (fa.name || ' to win', fb.name || ' to win') AND f.event_id = 1
           ORDER BY rb.fight_id LIMIT 1`
        )
        .get()
    ) as { fight_id: number; pick: string; confidence: number; fighter_a_id: number; fighter_b_id: number; fighter_id: number };
    expect(row).toBeTruthy();
    const otherId = row.fighter_id === row.fighter_a_id ? row.fighter_b_id : row.fighter_a_id;
    // A long price on X (same book and time as the other side) so EV is positive.
    const other = writeDb((db) =>
      db
        .prepare(
          `SELECT odds_decimal, book, captured_at FROM odds_snapshots WHERE fight_id = ? AND selection = ?
           ORDER BY captured_at DESC, id DESC LIMIT 1`
        )
        .get(row.fight_id, `ml:${otherId}`)
    ) as { odds_decimal: number; book: string; captured_at: string };
    const saved = writeDb((db) => {
      const preds = db
        .prepare("SELECT * FROM predictions WHERE fight_id = ? AND source_type = 'ai' AND picked_fighter_id = ?")
        .all(row.fight_id, row.fighter_id) as Record<string, unknown>[];
      db.prepare("DELETE FROM predictions WHERE fight_id = ? AND source_type = 'ai' AND picked_fighter_id = ?").run(
        row.fight_id,
        row.fighter_id
      );
      const id = db
        .prepare(
          `INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label, odds_decimal, source, book, captured_at)
           VALUES (?, 'moneyline', ?, ?, 'test', 50, 'demo', ?, ?)`
        )
        .run(row.fight_id, `ml:${row.fighter_id}`, row.fighter_id, other.book, other.captured_at).lastInsertRowid;
      return { preds, id: Number(id) };
    });
    try {
      const { body } = await getValue("?limit=500");
      const spot = body.spots.find((s) => s.fightId === row.fight_id && s.selection === `ml:${row.fighter_id}`)!;
      expect(spot).toBeTruthy();
      expect(spot.kind).toBe("bet");
      expect(spot.label).toBe(row.pick);
      expect(spot.modelProb).toBe(row.confidence);
      expect(spot.price).toBe(50);
      expect(spot.opposingPrice).toBe(other.odds_decimal);
      const a = assess(
        row.confidence,
        { odds: 50, source: "demo", book: other.book, capturedAt: other.captured_at },
        { bankroll: 0, kellyFraction: 0, maxStakePct: 0 },
        { odds: other.odds_decimal, source: "demo", book: other.book, capturedAt: other.captured_at }
      )!;
      expect(spot.fairProb).toBeCloseTo(a.pMarket, 12);
      expect(spot.devigged).toBe(a.devigged);
      // No second spot for the same bet under its own bet: selection.
      expect(body.spots.filter((s) => s.fightId === row.fight_id && s.label === row.pick)).toHaveLength(1);
    } finally {
      writeDb((db) => {
        db.prepare("DELETE FROM odds_snapshots WHERE id = ?").run(saved.id);
        for (const r of saved.preds) {
          const cols = Object.keys(r);
          db.prepare(`INSERT INTO predictions (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(
            ...cols.map((c) => r[c])
          );
        }
      });
    }
  });
});
