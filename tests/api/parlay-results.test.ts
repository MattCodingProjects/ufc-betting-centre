import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import type { FightResult } from "@/lib/parlay";
import { setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";

const dbFile = setupSeededDb();

async function get(query: string) {
  const { GET } = await import("@/app/api/parlay/results/route");
  return callRoute<FightResult[] | { error: string }>(GET, `/api/parlay/results${query}`);
}

describe("GET /api/parlay/results", () => {
  it("returns winner, method, round, clock and names for the requested fights", async () => {
    const res = await get("?ids=31,32,31");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = res.body as FightResult[];
    expect(body.map((r) => r.fightId).sort()).toEqual([31, 32]);
    const f31 = body.find((r) => r.fightId === 31)!;
    expect(f31).toEqual({
      fightId: 31,
      fighterAId: 23,
      fighterAName: "Valen Ashcombe",
      fighterBId: 17,
      fighterBName: "Osric Bramblewood",
      winnerId: 17,
      resultMethod: "Submission",
      resultRound: 3,
      resultTime: "4:25",
      resultDetail: "Rear-naked choke",
      status: "final",
      scheduledRounds: 5,
      titleBout: false,
    });
  });

  it("schedules five rounds for title bouts and main events, three otherwise", async () => {
    const body = (await get("?ids=1,2,13,14,31,32,41,42")).body as FightResult[];
    const rounds = Object.fromEntries(body.map((r) => [r.fightId, r.scheduledRounds]));
    // 1: title bout and main event; 13 and 31: main events; 41: title bout.
    expect(rounds).toEqual({ 1: 5, 2: 3, 13: 5, 14: 3, 31: 5, 32: 3, 41: 5, 42: 3 });
    const titles = Object.fromEntries(body.map((r) => [r.fightId, r.titleBout]));
    expect(titles).toMatchObject({ 13: false, 31: false, 41: true, 42: false });

    // A title bout lower on the card is still five rounds.
    const db = new Database(dbFile());
    try {
      db.prepare("UPDATE fights SET weight_class = 'Bantamweight Title Bout' WHERE id = 42").run();
      const again = (await get("?ids=42")).body as FightResult[];
      expect(again[0].scheduledRounds).toBe(5);
      expect(again[0].titleBout).toBe(true);
    } finally {
      db.prepare("UPDATE fights SET weight_class = 'Bantamweight Bout' WHERE id = 42").run();
      db.close();
    }
  });

  it("reports upcoming fights as pending", async () => {
    const body = (await get("?ids=1")).body as FightResult[];
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ fightId: 1, winnerId: null, resultMethod: null, status: "pending" });
  });

  it("treats Draw and No Contest as final", async () => {
    const db = new Database(dbFile());
    try {
      db.prepare(
        "UPDATE fights SET winner_id = NULL, result_method = 'Draw', result_round = 3, result_time = '5:00' WHERE id = 33"
      ).run();
      db.prepare(
        "UPDATE fights SET winner_id = NULL, result_method = 'No Contest', result_round = 1, result_time = '0:45' WHERE id = 34"
      ).run();
    } finally {
      db.close();
    }
    const body = (await get("?ids=33,34")).body as FightResult[];
    const byId = new Map(body.map((r) => [r.fightId, r]));
    expect(byId.get(33)).toMatchObject({ winnerId: null, resultMethod: "Draw", status: "final" });
    expect(byId.get(34)).toMatchObject({ winnerId: null, resultMethod: "No Contest", resultRound: 1, status: "final" });
  });

  it("accepts an empty list", async () => {
    const res = await get("?ids=");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it.each(["?ids=abc", "?ids=0", "?ids=-1", "?ids=1.5", "?ids=01", "?ids=99999999999999999999"])(
    "rejects %s with a no-store 400",
    async (query) => {
      const res = await get(query);
      expect(res.status).toBe(400);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect((res.body as { error: string }).error).toMatch(/^Invalid fight id/);
    }
  );

  it("caps the number of ids", async () => {
    const ids = Array.from({ length: 101 }, (_, i) => i + 1).join(",");
    const res = await get(`?ids=${ids}`);
    expect(res.status).toBe(400);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((res.body as { error: string }).error).toMatch(/Too many/);
  });

  it("falls back to the last week of fights without ids", async () => {
    const res = await get("");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });
});
