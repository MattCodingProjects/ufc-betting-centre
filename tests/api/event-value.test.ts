import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { openRawDb, setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";
import { devig2, impliedProb, overround2 } from "@/lib/odds";

const dbFile = setupSeededDb();

interface FightValue {
  id: number;
  fighter_a_id: number;
  fighter_b_id: number;
  fighter_a_name: string;
  fighter_a_probability: number | null;
  fighter_b_probability: number | null;
  fighter_a_price: number | null;
  fighter_b_price: number | null;
  fighter_a_fair: number | null;
  fighter_b_fair: number | null;
  fighter_a_edge: number | null;
  fighter_b_edge: number | null;
  fighter_a_ev: number | null;
  fighter_b_ev: number | null;
  market_devigged: boolean | null;
  market_vig_note: string | null;
  ai_pick_id: number | null;
}

interface EventBody {
  event: { id: number };
  fights: FightValue[];
  isPast: boolean;
  aiCorrect: number;
  aiTotal: number;
}

async function getEvent(eventId: number) {
  const { GET } = await import("@/app/api/events/[eventId]/route");
  return callRoute<EventBody>(GET, `/api/events/${eventId}`, { eventId: String(eventId) });
}

function latestPrice(fightId: number, fighterId: number): number | null {
  const raw = openRawDb(dbFile());
  try {
    const row = raw
      .prepare(
        `SELECT odds_decimal FROM odds_snapshots WHERE fight_id = ? AND selection = ?
         ORDER BY captured_at DESC, id DESC LIMIT 1`
      )
      .get(fightId, `ml:${fighterId}`) as { odds_decimal: number } | undefined;
    return row?.odds_decimal ?? null;
  } finally {
    raw.close();
  }
}

function insertPrice(fightId: number, fighterId: number, odds: number, capturedAt: string): number {
  const db = new Database(dbFile());
  try {
    return Number(
      db
        .prepare(
          `INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label, odds_decimal, source, captured_at)
           VALUES (?, 'moneyline', ?, ?, 'test', ?, 'manual', ?)`
        )
        .run(fightId, `ml:${fighterId}`, fighterId, odds, capturedAt).lastInsertRowid
    );
  } finally {
    db.close();
  }
}

describe("GET /api/events/[eventId] value columns", () => {
  it("keeps the existing fields and adds price, fair probability and edge per side", async () => {
    const res = await getEvent(1);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.body.event.id).toBe(1);
    expect(res.body.isPast).toBe(false);
    expect(res.body.fights.length).toBe(12);
    for (const f of res.body.fights) {
      for (const key of [
        "fighter_a_name",
        "fighter_a_probability",
        "ai_pick_id",
        "fighter_a_price",
        "fighter_b_price",
        "fighter_a_fair",
        "fighter_b_fair",
        "fighter_a_edge",
        "fighter_b_edge",
        "market_devigged",
      ]) {
        expect(f).toHaveProperty(key);
      }
    }
  });

  it("uses the latest moneyline price and de-vigs a two-sided market with a margin", async () => {
    const res = await getEvent(1);
    const f = res.body.fights.find((x) => x.id === 1)!;
    expect(f.fighter_a_price).toBe(latestPrice(1, f.fighter_a_id));
    expect(f.fighter_b_price).toBe(latestPrice(1, f.fighter_b_id));
    const pa = f.fighter_a_price!;
    const pb = f.fighter_b_price!;
    expect(overround2(pa, pb)).toBeGreaterThanOrEqual(0);
    expect(f.market_devigged).toBe(true);
    expect(f.fighter_a_fair).toBeCloseTo(devig2(pa, pb), 12);
    expect(f.fighter_b_fair).toBeCloseTo(devig2(pb, pa), 12);
    expect(f.fighter_a_edge).toBeCloseTo(f.fighter_a_probability! - devig2(pa, pb), 12);
    expect(f.fighter_b_edge).toBeCloseTo(f.fighter_b_probability! - devig2(pb, pa), 12);
  });

  it("gives null value columns for an unanalysed, unpriced card", async () => {
    const res = await getEvent(3);
    expect(res.status).toBe(200);
    for (const f of res.body.fights) {
      expect(f.fighter_a_edge).toBeNull();
      expect(f.fighter_b_edge).toBeNull();
      if (f.fighter_a_price === null) expect(f.fighter_a_fair).toBeNull();
    }
  });

  it("breaks a captured_at tie by the highest id", async () => {
    const before = (await getEvent(1)).body.fights.find((x) => x.id === 2)!;
    const at = "2099-01-01 00:00:00";
    insertPrice(2, before.fighter_a_id, 9.5, at);
    insertPrice(2, before.fighter_a_id, 8.5, at);
    const after = (await getEvent(1)).body.fights.find((x) => x.id === 2)!;
    expect(after.fighter_a_price).toBe(8.5);
  });

  it("does not remove vig when the two prices sum under 100%", async () => {
    const before = (await getEvent(1)).body.fights.find((x) => x.id === 3)!;
    const at = "2099-01-02 00:00:00";
    insertPrice(3, before.fighter_a_id, 2.5, at);
    insertPrice(3, before.fighter_b_id, 2.5, at);
    const f = (await getEvent(1)).body.fights.find((x) => x.id === 3)!;
    expect(overround2(2.5, 2.5)).toBeLessThan(0);
    expect(f.market_devigged).toBe(false);
    expect(f.fighter_a_fair).toBeCloseTo(impliedProb(2.5), 12);
    expect(f.fighter_a_edge).toBeCloseTo(f.fighter_a_probability! - impliedProb(2.5), 12);
  });

  it("uses only the raw implied probability when one side is unpriced", async () => {
    const db = new Database(dbFile());
    let fight: { id: number; fighter_a_id: number; fighter_b_id: number };
    try {
      fight = db.prepare("SELECT id, fighter_a_id, fighter_b_id FROM fights WHERE id = 4").get() as typeof fight;
      db.prepare("DELETE FROM odds_snapshots WHERE fight_id = 4 AND selection = ?").run(`ml:${fight.fighter_b_id}`);
    } finally {
      db.close();
    }
    const f = (await getEvent(1)).body.fights.find((x) => x.id === 4)!;
    expect(f.fighter_b_price).toBeNull();
    expect(f.fighter_b_fair).toBeNull();
    expect(f.fighter_b_edge).toBeNull();
    expect(f.market_devigged).toBe(false);
    expect(f.fighter_a_fair).toBeCloseTo(impliedProb(f.fighter_a_price!), 12);
  });

  it("never de-vigs a hand-entered price against the book price for the other side (QA bug 1)", async () => {
    const before = (await getEvent(1)).body.fights.find((x) => x.id === 1)!;
    expect(before.market_devigged).toBe(true);
    // Fight 1: Halvorsen (a) -588 at DemoBook, model 0.80. Type +150 for Northcott (b).
    insertPrice(1, before.fighter_b_id, 2.5, "2099-01-03 00:00:00");
    const f = (await getEvent(1)).body.fights.find((x) => x.id === 1)!;
    expect(f.fighter_b_price).toBe(2.5);
    expect(f.market_devigged).toBe(false);
    expect(f.market_vig_note).toBe("DIFFERENT SOURCES");
    expect(f.fighter_a_fair).toBeCloseTo(impliedProb(f.fighter_a_price!), 12);
    expect(f.fighter_a_ev!).toBeLessThan(0);
    expect(f.fighter_a_edge!).toBeLessThanOrEqual(0);
    // Same rule for the side with the typed price.
    expect(f.fighter_b_fair).toBeCloseTo(0.4, 12);
  });

  it("never gives a positive edge to a side whose EV is not positive", async () => {
    let sides = 0;
    for (const eventId of [1, 2, 3, 4]) {
      const res = await getEvent(eventId);
      if (res.status !== 200) continue;
      for (const f of res.body.fights) {
        for (const [e, v] of [
          [f.fighter_a_edge, f.fighter_a_ev],
          [f.fighter_b_edge, f.fighter_b_ev],
        ] as const) {
          if (e === null) continue;
          sides++;
          if (v! <= 0) expect(e).toBeLessThanOrEqual(0);
          if (e > 0) expect(v!).toBeGreaterThan(0);
        }
      }
    }
    expect(sides).toBeGreaterThan(10);
  });

  it("still validates the event id", async () => {
    expect((await getEvent(99999)).status).toBe(404);
    const { GET } = await import("@/app/api/events/[eventId]/route");
    expect((await callRoute(GET, "/api/events/abc", { eventId: "abc" })).status).toBe(400);
  });
});
