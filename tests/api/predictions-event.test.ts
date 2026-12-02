import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";

const dbFile = setupSeededDb();

interface Body {
  event: { id: number; name: string; date: string; venue: string; location: string; isPast: boolean };
  fights: {
    id: number;
    fighter_a_id: number;
    fighter_b_id: number;
    winner_id: number | null;
    result_method: string | null;
    result_round: number | null;
    result_time: string | null;
  }[];
  predictions: { id: number; fight_id: number; source_name: string; picked_fighter_id: number }[];
  critics: string[];
}

async function getPredictions(eventId: string) {
  const { GET } = await import("@/app/api/predictions/[eventId]/route");
  return callRoute<Body>(GET, `/api/predictions/${eventId}`, { eventId });
}

describe("GET /api/predictions/[eventId]", () => {
  it("returns event meta and results for a past card", async () => {
    const res = await getPredictions("4");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.body.event).toMatchObject({ id: 4, isPast: true });
    expect(res.body.event.name).toBeTruthy();
    expect(res.body.fights.length).toBe(10);
    for (const f of res.body.fights) {
      expect([f.fighter_a_id, f.fighter_b_id]).toContain(f.winner_id);
      expect(f.result_method).toBeTruthy();
    }
    expect(res.body.critics.length).toBeGreaterThan(0);
    expect(res.body.critics).toEqual([...res.body.critics].sort());
  });

  it("marks an upcoming card as not past, with no results", async () => {
    const res = await getPredictions("1");
    expect(res.status).toBe(200);
    expect(res.body.event).toMatchObject({ id: 1, isPast: false });
    for (const f of res.body.fights) {
      expect(f.winner_id).toBeNull();
      expect(f.result_method).toBeNull();
    }
  });

  it("returns only each critic's latest pick per fight", async () => {
    const file = dbFile();
    const db = new Database(file);
    let newId = 0;
    let fightId = 0;
    try {
      const old = db
        .prepare(
          `SELECT p.* FROM predictions p JOIN fights f ON f.id = p.fight_id
           WHERE f.event_id = 4 AND p.source_type = 'critic' ORDER BY p.id LIMIT 1`
        )
        .get() as { fight_id: number; source_name: string; picked_fighter_id: number };
      fightId = old.fight_id;
      newId = Number(
        db
          .prepare(
            `INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id, confidence)
             VALUES (?, 'critic', ?, ?, 0.55)`
          )
          .run(old.fight_id, old.source_name, old.picked_fighter_id).lastInsertRowid
      );
    } finally {
      db.close();
    }
    const res = await getPredictions("4");
    const keys = res.body.predictions.map((p) => `${p.source_name}|${p.fight_id}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(res.body.predictions.some((p) => p.id === newId && p.fight_id === fightId)).toBe(true);
  });

  it("404s an unknown event and 400s a malformed id", async () => {
    expect((await getPredictions("9999")).status).toBe(404);
    expect((await getPredictions("abc")).status).toBe(400);
    expect((await getPredictions("04")).status).toBe(400);
  });
});
