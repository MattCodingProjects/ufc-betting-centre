import Database from "better-sqlite3";
import { beforeAll, describe, expect, it } from "vitest";
import { setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";
import { eventIsCurrentSql, eventIsPastSql } from "@/lib/eventDates";

/**
 * A card the scraper stores with date = '' (date not announced yet) has not
 * happened: every route must treat it as current/upcoming, never as past.
 */

const dbFile = setupSeededDb();

let tbaEventId = 0;
let tbaFightId = 0;
let fighterA = 0;
let fighterB = 0;

beforeAll(() => {
  const db = new Database(dbFile());
  try {
    tbaEventId = Number(
      db.prepare("INSERT INTO events (name, date) VALUES ('UFC TBA Test Card', '')").run().lastInsertRowid
    );
    const [a, b] = db.prepare("SELECT id FROM fighters ORDER BY id LIMIT 2").all() as { id: number }[];
    fighterA = a.id;
    fighterB = b.id;
    tbaFightId = Number(
      db
        .prepare("INSERT INTO fights (event_id, fighter_a_id, fighter_b_id, bout_order) VALUES (?, ?, ?, 1)")
        .run(tbaEventId, fighterA, fighterB).lastInsertRowid
    );
    db.prepare(
      `INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id, confidence)
       VALUES (?, 'ai', 'Claude', ?, 0.6)`
    ).run(tbaFightId, fighterA);
  } finally {
    db.close();
  }
});

describe("eventDates SQL fragments", () => {
  it("class '', NULL and recent dates as current and older dates as past", () => {
    const db = new Database(":memory:");
    try {
      const check = (value: string | null) =>
        db
          .prepare(`SELECT ${eventIsPastSql("d")} AS past, ${eventIsCurrentSql("d")} AS current FROM (SELECT ? AS d)`)
          .get(value) as { past: number; current: number };
      const { today, yesterday, older } = db
        .prepare(
          "SELECT date('now') AS today, date('now', '-1 day') AS yesterday, date('now', '-2 day') AS older"
        )
        .get() as { today: string; yesterday: string; older: string };
      expect(check("")).toEqual({ past: 0, current: 1 });
      expect(check(null)).toEqual({ past: 0, current: 1 });
      expect(check(today)).toEqual({ past: 0, current: 1 });
      expect(check(yesterday)).toEqual({ past: 0, current: 1 });
      expect(check(older)).toEqual({ past: 1, current: 0 });
      expect(check("2099-01-01")).toEqual({ past: 0, current: 1 });
    } finally {
      db.close();
    }
  });
});

describe("TBA events (date = '')", () => {
  it("are listed by /api/events, after every dated card", async () => {
    const { GET } = await import("@/app/api/events/route");
    const res = await callRoute<{ id: number; date: string }[]>(GET, "/api/events");
    expect(res.status).toBe(200);
    const ids = res.body.map((e) => e.id);
    expect(ids).toContain(tbaEventId);
    expect(res.body.at(-1)?.id).toBe(tbaEventId);
    expect(res.body[0].date).not.toBe("");
  });

  it("are not in the archive", async () => {
    const { GET } = await import("@/app/api/events/archive/route");
    const res = await callRoute<{ events: { id: number; date: string }[]; total: number }>(
      GET,
      "/api/events/archive?limit=100"
    );
    expect(res.status).toBe(200);
    expect(res.body.events.map((e) => e.id)).not.toContain(tbaEventId);
    for (const e of res.body.events) expect(e.date).not.toBe("");
    expect(res.body.total).toBe(res.body.events.length);
  });

  it("are not past on the event page", async () => {
    const { GET } = await import("@/app/api/events/[eventId]/route");
    const res = await callRoute<{ isPast: boolean }>(GET, `/api/events/${tbaEventId}`, {
      eventId: String(tbaEventId),
    });
    expect(res.status).toBe(200);
    expect(res.body.isPast).toBe(false);
  });

  it("are not past in critic predictions", async () => {
    const { GET } = await import("@/app/api/predictions/[eventId]/route");
    const res = await callRoute<{ event: { isPast: boolean } }>(GET, `/api/predictions/${tbaEventId}`, {
      eventId: String(tbaEventId),
    });
    expect(res.status).toBe(200);
    expect(res.body.event.isPast).toBe(false);
  });

  it("offer parlay legs", async () => {
    const { GET } = await import("@/app/api/parlay/options/route");
    const res = await callRoute<{ fightId: number; eventId: number }[]>(GET, "/api/parlay/options");
    expect(res.status).toBe(200);
    expect(res.body.map((f) => f.fightId)).toContain(tbaFightId);
  });

  it("are listed with their fights by /api/fighters", async () => {
    const { GET } = await import("@/app/api/fighters/route");
    const res = await callRoute<{ id: number; fights: unknown[] }[]>(GET, "/api/fighters");
    expect(res.status).toBe(200);
    const tba = res.body.find((e) => e.id === tbaEventId);
    expect(tba?.fights).toHaveLength(1);
    expect(res.body.at(-1)?.id).toBe(tbaEventId);
  });
});
