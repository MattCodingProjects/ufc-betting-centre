import { describe, expect, it } from "vitest";
import { openRawDb, setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";

const dbFile = setupSeededDb();

interface EventRow {
  id: number;
  name: string;
  date: string;
  fight_count: number;
  main_event: string | null;
}

describe("test database", () => {
  it("routes read a per-file copy, never database/ufc.db", async () => {
    const { dbPath } = await import("@/lib/db");
    expect(dbPath()).toBe(dbFile());
    expect(dbPath()).not.toMatch(/database[\\/]ufc\.db$/);
  });
});

describe("GET /api/events", () => {
  it("returns only current events (date >= today - 1), sorted by date", async () => {
    const { GET } = await import("@/app/api/events/route");
    const res = await callRoute<EventRow[]>(GET, "/api/events");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);

    const raw = openRawDb(dbFile());
    try {
      const { cutoff } = raw.prepare("SELECT date('now', '-1 day') AS cutoff").get() as { cutoff: string };
      const expectedIds = (
        raw.prepare("SELECT id FROM events WHERE date >= date('now', '-1 day') ORDER BY date, id").all() as {
          id: number;
        }[]
      ).map((r) => r.id);
      const pastCount = (
        raw.prepare("SELECT COUNT(*) AS n FROM events WHERE date < date('now', '-1 day')").get() as { n: number }
      ).n;

      expect(res.body.length).toBeGreaterThan(0);
      expect(pastCount).toBeGreaterThan(0); // the seed has past events that must be excluded
      for (const e of res.body) expect(e.date >= cutoff).toBe(true);
      const dates = res.body.map((e) => e.date);
      expect(dates).toEqual([...dates].sort());
      expect(res.body.map((e) => e.id).sort((a, b) => a - b)).toEqual([...expectedIds].sort((a, b) => a - b));
    } finally {
      raw.close();
    }
  });

  it("includes the demo upcoming events 1 to 3 but not past events 4 and 5", async () => {
    const { GET } = await import("@/app/api/events/route");
    const res = await callRoute<EventRow[]>(GET, "/api/events");
    const ids = res.body.map((e) => e.id);
    expect(ids).toEqual(expect.arrayContaining([1, 2, 3]));
    expect(ids).not.toContain(4);
    expect(ids).not.toContain(5);
    const first = res.body.find((e) => e.id === 1)!;
    expect(first.fight_count).toBe(12);
    expect(first.main_event).toMatch(/ vs\. /);
  });
});

describe("GET /api/events/[eventId]", () => {
  it("returns the event with its fights, main event first", async () => {
    const { GET } = await import("@/app/api/events/[eventId]/route");
    const res = await callRoute<{ event: { id: number }; fights: { id: number; bout_order: number }[] }>(
      GET,
      "/api/events/1",
      { eventId: "1" }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(Object.keys(res.body).sort()).toEqual(["aiCorrect", "aiTotal", "event", "fights", "isPast"]);
    expect(res.body.event.id).toBe(1);
    expect(res.body.fights).toHaveLength(12);
    expect(res.body.fights[0].id).toBe(1);
    const orders = res.body.fights.map((f) => f.bout_order);
    expect(orders).toEqual([...orders].sort((a, b) => b - a));
  });

  it("returns 404 for an unknown event", async () => {
    const { GET } = await import("@/app/api/events/[eventId]/route");
    const res = await callRoute(GET, "/api/events/999", { eventId: "999" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Event not found" });
  });

  it.each(["abc", "0", "-1", "1.5", "01", "1e2", ""])("returns 400 for id %j", async (eventId) => {
    const { GET } = await import("@/app/api/events/[eventId]/route");
    const res = await callRoute(GET, `/api/events/${encodeURIComponent(eventId)}`, { eventId });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Invalid event id" });
  });
});

describe("GET /api/predictions/[eventId]", () => {
  it("returns fights, critic predictions and the sorted critic list", async () => {
    const { GET } = await import("@/app/api/predictions/[eventId]/route");
    const res = await callRoute<{
      fights: { id: number }[];
      predictions: { source_type: string; source_name: string; fight_id: number }[];
      critics: string[];
    }>(GET, "/api/predictions/1", { eventId: "1" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(Object.keys(res.body).sort()).toEqual(["critics", "event", "fights", "predictions"]);
    expect(res.body.fights).toHaveLength(12);
    expect(res.body.predictions.length).toBeGreaterThan(0);
    const fightIds = new Set(res.body.fights.map((f) => f.id));
    for (const p of res.body.predictions) {
      expect(p.source_type).toBe("critic");
      expect(fightIds.has(p.fight_id)).toBe(true);
    }
    const names = [...new Set(res.body.predictions.map((p) => p.source_name))].sort();
    expect(res.body.critics).toEqual(names);
  });

  it("returns 404 for an unknown event", async () => {
    const { GET } = await import("@/app/api/predictions/[eventId]/route");
    const res = await callRoute(GET, "/api/predictions/999", { eventId: "999" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Event not found" });
  });

  it.each(["abc", "0", "2.0"])("returns 400 for id %j", async (eventId) => {
    const { GET } = await import("@/app/api/predictions/[eventId]/route");
    const res = await callRoute(GET, `/api/predictions/${eventId}`, { eventId });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Invalid event id" });
  });
});
