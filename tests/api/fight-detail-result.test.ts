import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { setupSeededDb } from "../helpers/db";
import { callRoute, type RouteHandler } from "../helpers/route";

/**
 * The fight detail API returns the result columns the fight page needs for
 * its RESULT banner and hit/miss marks: winner_id, result_method,
 * result_round, result_time and result_detail (null before a result).
 */

const dbPath = setupSeededDb();

async function loadGet(): Promise<RouteHandler> {
  return (await import("@/app/api/events/[eventId]/fights/[fightId]/route")).GET;
}

interface FightBody {
  fight: Record<string, unknown> & { id: number; event_id: number };
}

async function getFight(eventId: number, fightId: number) {
  const res = await callRoute<FightBody>(await loadGet(), `/api/events/${eventId}/fights/${fightId}`, {
    eventId: String(eventId),
    fightId: String(fightId),
  });
  expect(res.status).toBe(200);
  return res.body.fight;
}

const RESULT_KEYS = ["winner_id", "result_method", "result_round", "result_time", "result_detail"];

function pick(where: string): { id: number; event_id: number } {
  const db = new Database(dbPath(), { readonly: true });
  try {
    const row = db.prepare(`SELECT id, event_id FROM fights WHERE ${where} ORDER BY id LIMIT 1`).get() as
      | { id: number; event_id: number }
      | undefined;
    if (!row) throw new Error(`no seeded fight where ${where}`);
    return row;
  } finally {
    db.close();
  }
}

describe("GET /api/events/[eventId]/fights/[fightId] result fields", () => {
  it("returns the winner and method of a decided fight", async () => {
    const f = pick("winner_id IS NOT NULL AND result_method IS NOT NULL AND result_round IS NOT NULL");
    const fight = await getFight(f.event_id, f.id);
    for (const key of RESULT_KEYS) expect(fight).toHaveProperty(key);
    expect(typeof fight.winner_id).toBe("number");
    expect(typeof fight.result_method).toBe("string");
    expect(typeof fight.result_round).toBe("number");
  });

  it("returns null result fields for a fight without a result", async () => {
    const f = pick("winner_id IS NULL AND result_method IS NULL");
    const fight = await getFight(f.event_id, f.id);
    for (const key of RESULT_KEYS) expect(fight[key]).toBeNull();
  });

  it("returns a draw with no winner", async () => {
    const f = pick("winner_id IS NOT NULL");
    const db = new Database(dbPath());
    db.prepare(
      "UPDATE fights SET winner_id = NULL, result_method = 'Draw', result_round = 3, result_time = '5:00', result_detail = 'Split' WHERE id = ?"
    ).run(f.id);
    db.close();
    const fight = await getFight(f.event_id, f.id);
    expect(fight.winner_id).toBeNull();
    expect(fight.result_method).toBe("Draw");
    expect(fight.result_round).toBe(3);
    expect(fight.result_time).toBe("5:00");
    expect(fight.result_detail).toBe("Split");
  });
});
