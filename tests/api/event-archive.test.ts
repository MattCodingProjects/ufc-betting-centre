import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";

const dbFile = setupSeededDb();

interface ArchiveEvent {
  id: number;
  name: string;
  date: string;
  fight_count: number;
  resolved_count: number;
  ai_correct: number;
  ai_total: number;
  main_event: string | null;
  main_event_result: {
    fight_id: number;
    fighter_a_id: number;
    fighter_b_id: number;
    winner_id: number | null;
    winner_name: string | null;
    method: string | null;
    round: number | null;
    time: string | null;
  } | null;
}

interface ArchiveBody {
  events: ArchiveEvent[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

interface EventFight {
  id: number;
  fighter_a_id: number;
  fighter_b_id: number;
  winner_id: number | null;
  result_method: string | null;
  result_round: number | null;
  result_time: string | null;
  result_detail: string | null;
  ai_pick_id: number | null;
}

interface EventBody {
  event: { id: number };
  fights: EventFight[];
  isPast: boolean;
  aiCorrect: number;
  aiTotal: number;
}

async function archive(query = "") {
  const { GET } = await import("@/app/api/events/archive/route");
  return callRoute<ArchiveBody>(GET, `/api/events/archive${query}`);
}

async function eventRoute(id: number) {
  const { GET } = await import("@/app/api/events/[eventId]/route");
  return callRoute<EventBody>(GET, `/api/events/${id}`, { eventId: String(id) });
}

describe("GET /api/events/archive", () => {
  it("returns past events 4 and 5, newest first, with counts and AI tallies", async () => {
    const res = await archive();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.body.total).toBe(2);
    expect(res.body.limit).toBe(20);
    expect(res.body.offset).toBe(0);
    expect(res.body.hasMore).toBe(false);
    expect(res.body.events.map((e) => e.id)).toEqual([4, 5]);
    expect(res.body.events[0].date > res.body.events[1].date).toBe(true);

    const [e4, e5] = res.body.events;
    expect(e4).toMatchObject({ fight_count: 10, resolved_count: 10, ai_correct: 8, ai_total: 10 });
    expect(e5).toMatchObject({ fight_count: 10, resolved_count: 10, ai_correct: 7, ai_total: 10 });
  });

  it("includes the main event and its result", async () => {
    const res = await archive();
    const e4 = res.body.events[0];
    expect(e4.main_event).toMatch(/ vs\. /);
    expect(e4.main_event_result).toMatchObject({
      fight_id: 31,
      fighter_a_id: 23,
      fighter_b_id: 17,
      winner_id: 17,
      method: "Submission",
      round: 3,
      time: "4:25",
    });
    expect(e4.main_event_result?.winner_name).toBeTruthy();
    expect(e4.main_event).toContain(e4.main_event_result!.winner_name!);
  });

  it("never lists current or upcoming events", async () => {
    const res = await archive("?limit=100");
    const ids = res.body.events.map((e) => e.id);
    for (const id of [1, 2, 3]) expect(ids).not.toContain(id);
  });

  it("paginates with limit and offset", async () => {
    const first = await archive("?limit=1&offset=0");
    expect(first.status).toBe(200);
    expect(first.body.events.map((e) => e.id)).toEqual([4]);
    expect(first.body).toMatchObject({ total: 2, limit: 1, offset: 0, hasMore: true });

    const second = await archive("?limit=1&offset=1");
    expect(second.body.events.map((e) => e.id)).toEqual([5]);
    expect(second.body).toMatchObject({ total: 2, limit: 1, offset: 1, hasMore: false });

    const beyond = await archive("?limit=5&offset=10");
    expect(beyond.status).toBe(200);
    expect(beyond.body.events).toEqual([]);
    expect(beyond.body.hasMore).toBe(false);
  });

  it.each([
    ["limit=0", "Invalid limit (integer 1 to 100)"],
    ["limit=101", "Invalid limit (integer 1 to 100)"],
    ["limit=abc", "Invalid limit (integer 1 to 100)"],
    ["limit=1.5", "Invalid limit (integer 1 to 100)"],
    ["offset=-1", "Invalid offset (integer >= 0)"],
    ["offset=x", "Invalid offset (integer >= 0)"],
  ])("returns 400 for %s", async (query, error) => {
    const res = await archive(`?${query}`);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
  });

  it("counts draws as resolved, excludes them from the AI tally, and handles events without fights", async () => {
    const db = new Database(dbFile());
    try {
      // Fight 41 (event 5 main event) becomes a draw; the AI picked 37 there.
      db.prepare("UPDATE fights SET winner_id = NULL, result_method = 'Draw' WHERE id = 41").run();
      // Fight 50 loses its result entirely.
      db.prepare(
        "UPDATE fights SET winner_id = NULL, result_method = NULL, result_round = NULL, result_time = NULL WHERE id = 50"
      ).run();
      db.prepare(
        "INSERT INTO events (name, date, venue, location) VALUES ('Empty Past Card', date('now', '-400 days'), '', '')"
      ).run();
    } finally {
      db.close();
    }

    const res = await archive();
    expect(res.body.total).toBe(3);
    expect(res.body.events.map((e) => e.name)).toEqual([
      "Demo Fight Night 6",
      "Demo Championship 2",
      "Empty Past Card",
    ]);
    const e5 = res.body.events[1];
    // Event 5 was 7/10 with fight 41 and fight 50 both AI misses.
    expect(e5).toMatchObject({ resolved_count: 9, ai_correct: 7, ai_total: 8 });
    expect(e5.main_event_result).toMatchObject({ fight_id: 41, winner_id: null, winner_name: null, method: "Draw" });

    const empty = res.body.events[2];
    expect(empty).toMatchObject({
      fight_count: 0,
      resolved_count: 0,
      ai_correct: 0,
      ai_total: 0,
      main_event: null,
      main_event_result: null,
    });
  });
});

describe("GET /api/events/[eventId] result fields", () => {
  it("marks a past event and tallies the AI picks", async () => {
    const res = await eventRoute(4);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["aiCorrect", "aiTotal", "event", "fights", "isPast"]);
    expect(res.body).toMatchObject({ isPast: true, aiCorrect: 8, aiTotal: 10 });
    const main = res.body.fights[0];
    expect(main).toMatchObject({
      id: 31,
      winner_id: 17,
      result_method: "Submission",
      result_round: 3,
      result_time: "4:25",
      result_detail: "Rear-naked choke",
      ai_pick_id: 23,
    });
    for (const f of res.body.fights) {
      expect([f.fighter_a_id, f.fighter_b_id]).toContain(f.ai_pick_id);
    }
  });

  it("picks the AI fighter with the highest confidence", async () => {
    const res = await eventRoute(1);
    expect(res.body).toMatchObject({ isPast: false, aiCorrect: 0, aiTotal: 0 });
    const db = new Database(dbFile(), { readonly: true });
    try {
      for (const f of res.body.fights) {
        const top = db
          .prepare(
            `SELECT picked_fighter_id FROM predictions WHERE fight_id = ? AND source_type = 'ai'
             ORDER BY confidence DESC, (reasoning IS NOT NULL) DESC, created_at DESC, id DESC LIMIT 1`
          )
          .get(f.id) as { picked_fighter_id: number } | undefined;
        expect(f.ai_pick_id).toBe(top ? top.picked_fighter_id : null);
        expect(f.winner_id).toBeNull();
      }
    } finally {
      db.close();
    }
  });

  it("returns null ai_pick_id for fights without AI predictions", async () => {
    const res = await eventRoute(3);
    expect(res.status).toBe(200);
    expect(res.body.isPast).toBe(false);
    expect(res.body.fights.length).toBeGreaterThan(0);
    for (const f of res.body.fights) expect(f.ai_pick_id).toBeNull();
  });
});
