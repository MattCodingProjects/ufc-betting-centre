import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";
import { SCRAPERS, type StatusResponse } from "@/lib/freshness";

const dbFile = setupSeededDb();

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

async function getStatus() {
  const { GET } = await import("@/app/api/status/route");
  return callRoute<StatusResponse>(GET, "/api/status");
}

describe("GET /api/status", () => {
  it("returns one entry per scraper with ISO UTC timestamps", async () => {
    const res = await getStatus();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.body.scrapers.map((s) => s.scraper)).toEqual([...SCRAPERS]);
    expect(res.body.generated_at).toMatch(ISO);
    expect(res.body.last_sync_at).toMatch(ISO);
    for (const s of res.body.scrapers) {
      expect(s.label).toBeTruthy();
      expect(s.stale_after_hours).toBeGreaterThan(0);
      expect(s.latest).not.toBeNull();
      expect(s.latest!.finished_at).toMatch(ISO);
      expect(s.latest!.started_at).toMatch(ISO);
      expect(s.last_success_at).toMatch(ISO);
      expect(s.data_updated_at === null || ISO.test(s.data_updated_at)).toBe(true);
    }
  });

  it("reflects the demo run states", async () => {
    const res = await getStatus();
    const by = Object.fromEntries(res.body.scrapers.map((s) => [s.scraper, s]));
    expect(by.events.latest!.status).toBe("success");
    expect(by.events.state).toBe("fresh");
    expect(by.fighters.state).toBe("partial");
    expect(by.social.state).toBe("fresh");
    expect(by.critics.state).toBe("failed");
    expect(by.analyze.state).toBe("skipped");
    expect(by.analyze.latest!.message).toBe("ANTHROPIC_API_KEY not set");
    expect(res.body.overall).toBe("failed");
    // events ran 2 h ago: the age is computed from UTC, not local time.
    const ageH = (Date.now() - Date.parse(by.events.latest!.finished_at!)) / 3600_000;
    expect(ageH).toBeGreaterThan(1.9);
    expect(ageH).toBeLessThan(2.2);
  });

  it("uses the newest row per scraper and recomputes staleness", async () => {
    const raw = new Database(dbFile());
    try {
      raw.prepare(
        `INSERT INTO scraper_runs (scraper, origin, status, started_at, finished_at)
         VALUES ('critics', 'script', 'success', datetime('now', '-1 minute'), datetime('now'))`
      ).run();
      raw.exec("DELETE FROM scraper_runs WHERE scraper = 'social'");
      raw.prepare(
        `INSERT INTO scraper_runs (scraper, origin, status, started_at, finished_at)
         VALUES ('social', 'script', 'success', datetime('now', '-40 hours'), datetime('now', '-40 hours'))`
      ).run();
    } finally {
      raw.close();
    }
    const res = await getStatus();
    const by = Object.fromEntries(res.body.scrapers.map((s) => [s.scraper, s]));
    expect(by.critics.state).toBe("fresh");
    expect(by.critics.latest!.origin).toBe("script");
    // social's only run is 40 h old against a 12 h threshold.
    expect(by.social.latest!.origin).toBe("script");
    expect(by.social.state).toBe("stale");
    expect(by.social.stale).toBe(true);
    expect(res.body.overall).toBe("stale");
  });

  it("reports never when no runs exist", async () => {
    const raw = new Database(dbFile());
    try {
      raw.exec("DELETE FROM scraper_runs");
    } finally {
      raw.close();
    }
    const res = await getStatus();
    expect(res.body.overall).toBe("never");
    expect(res.body.last_sync_at).toBeNull();
    for (const s of res.body.scrapers) {
      expect(s.latest).toBeNull();
      expect(s.state).toBe("never");
      expect(s.stale).toBe(true);
    }
  });
});
