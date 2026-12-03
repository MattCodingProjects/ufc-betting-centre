import { afterEach, describe, expect, it } from "vitest";
import {
  ageLabel,
  formatAge,
  isStale,
  newestIso,
  overallState,
  parseRunResult,
  parseSqliteUtc,
  scraperState,
  skipLabel,
  sqliteToIso,
  stripRunResult,
  toSqliteUtc,
  type ScraperStatus,
} from "./freshness";

const ORIGINAL_TZ = process.env.TZ;
afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

describe("parseSqliteUtc", () => {
  it("reads datetime('now') strings as UTC", () => {
    expect(parseSqliteUtc("2026-12-02 16:41:39")?.toISOString()).toBe("2026-12-02T16:41:39.000Z");
    expect(parseSqliteUtc("2026-12-02T16:41:39")?.toISOString()).toBe("2026-12-02T16:41:39.000Z");
    expect(parseSqliteUtc("2026-12-02 16:41:39.250")?.toISOString()).toBe("2026-12-02T16:41:39.250Z");
    expect(parseSqliteUtc("2026-12-02 16:41")?.toISOString()).toBe("2026-12-02T16:41:00.000Z");
    expect(parseSqliteUtc("2026-12-02")?.toISOString()).toBe("2026-12-02T00:00:00.000Z");
  });

  it("keeps an explicit zone", () => {
    expect(parseSqliteUtc("2026-12-02T16:41:39Z")?.toISOString()).toBe("2026-12-02T16:41:39.000Z");
    expect(parseSqliteUtc("2026-12-02T16:41:39.000Z")?.toISOString()).toBe("2026-12-02T16:41:39.000Z");
    expect(parseSqliteUtc("2026-12-02 18:41:39+02:00")?.toISOString()).toBe("2026-12-02T16:41:39.000Z");
  });

  it("rejects empty and malformed input", () => {
    for (const bad of [null, undefined, "", "   ", "yesterday", "2026-13-45 99:99:99", "16:41:39"]) {
      expect(parseSqliteUtc(bad)).toBeNull();
    }
  });

  it("does not depend on the process time zone", () => {
    const zones = ["UTC", "America/Los_Angeles", "Asia/Kolkata", "Pacific/Kiritimati", "Pacific/Pago_Pago"];
    for (const tz of zones) {
      process.env.TZ = tz;
      expect(parseSqliteUtc("2026-12-02 16:41:39")?.getTime()).toBe(Date.UTC(2026, 11, 2, 16, 41, 39));
      expect(sqliteToIso("2026-07-01 23:30:00")).toBe("2026-07-01T23:30:00.000Z");
    }
    // Sanity check that switching TZ is effective: the naive parse is local.
    process.env.TZ = "America/Los_Angeles";
    expect(new Date("2026-12-02T16:41:39").getTime()).not.toBe(Date.UTC(2026, 11, 2, 16, 41, 39));
  });

  it("round-trips through toSqliteUtc", () => {
    const d = new Date(Date.UTC(2026, 0, 5, 3, 4, 5));
    expect(toSqliteUtc(d)).toBe("2026-01-05 03:04:05");
    expect(parseSqliteUtc(toSqliteUtc(d))?.getTime()).toBe(d.getTime());
  });
});

describe("ages", () => {
  const now = Date.UTC(2026, 11, 2, 18, 41, 39);
  it("formats elapsed time", () => {
    expect(formatAge(0)).toBe("JUST NOW");
    expect(formatAge(59_000)).toBe("JUST NOW");
    expect(formatAge(5 * 60_000)).toBe("5 MIN AGO");
    expect(formatAge(2 * 3600_000 + 59 * 60_000)).toBe("2 H AGO");
    expect(formatAge(26 * 3600_000)).toBe("1 D AGO");
    expect(formatAge(-5000)).toBe("JUST NOW");
  });

  it("ageLabel uses UTC parsing in any zone", () => {
    for (const tz of ["UTC", "America/Los_Angeles", "Asia/Tokyo"]) {
      process.env.TZ = tz;
      expect(ageLabel("2026-12-02 16:41:39", now)).toBe("2 H AGO");
    }
    expect(ageLabel(null, now)).toBeNull();
  });
});

describe("states", () => {
  const now = Date.UTC(2026, 11, 2, 18, 0, 0);
  const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();

  it("applies per-scraper thresholds", () => {
    expect(isStale("events", hoursAgo(23), now)).toBe(false);
    expect(isStale("events", hoursAgo(25), now)).toBe(true);
    expect(isStale("fighters", hoursAgo(6 * 24), now)).toBe(false);
    expect(isStale("fighters", hoursAgo(8 * 24), now)).toBe(true);
    expect(isStale("social", hoursAgo(13), now)).toBe(true);
    expect(isStale("analyze", null, now)).toBe(true);
  });

  it("maps latest status and age to a display state", () => {
    expect(scraperState("events", null, null, now)).toBe("never");
    expect(scraperState("events", "success", hoursAgo(2), now)).toBe("fresh");
    expect(scraperState("events", "success", hoursAgo(30), now)).toBe("stale");
    expect(scraperState("fighters", "partial", hoursAgo(26), now)).toBe("partial");
    expect(scraperState("critics", "failed", hoursAgo(5), now)).toBe("failed");
    expect(scraperState("analyze", "skipped", hoursAgo(30), now)).toBe("skipped");
  });

  it("derives the navbar state", () => {
    const s = (
      scraper: ScraperStatus["scraper"],
      status: "success" | "failed" | null,
      lastGood: string | null
    ) => ({
      scraper,
      last_success_at: lastGood,
      latest: status ? ({ status } as ScraperStatus["latest"]) : null,
    });
    expect(overallState([s("events", null, null)], now)).toBe("never");
    expect(overallState([s("events", "success", hoursAgo(1))], now)).toBe("fresh");
    expect(overallState([s("events", "success", hoursAgo(1)), s("social", "success", hoursAgo(20))], now)).toBe("stale");
    expect(overallState([s("events", "success", hoursAgo(1)), s("critics", "failed", hoursAgo(3))], now)).toBe("failed");
  });

  it("newestIso picks the latest timestamp", () => {
    expect(newestIso([null, "2026-12-01 10:00:00", "2026-12-02T09:00:00Z", "junk"])).toBe("2026-12-02T09:00:00.000Z");
    expect(newestIso([null, undefined])).toBeNull();
  });

  it("shortens skip reasons", () => {
    expect(skipLabel("ANTHROPIC_API_KEY not set")).toBe("NO API KEY");
    expect(skipLabel("no fights for the next event")).toBe("NO FIGHTS");
    expect(skipLabel("maintenance")).toBe("MAINTENANCE");
    expect(skipLabel(null)).toBeNull();
  });
});

describe("parseRunResult", () => {
  it("returns the last valid result line", () => {
    const out = [
      "2026-12-02 10:00:00 INFO    scraper.analyze: hello",
      'UFC_RUN_RESULT {"scraper": "analyze", "status": "success", "exit_code": 0}',
      'UFC_RUN_RESULT {"scraper": "analyze", "status": "skipped", "exit_code": 0, "skip_reason": "ANTHROPIC_API_KEY not set", "message": "ANTHROPIC_API_KEY not set", "recorded": true}',
      "",
    ].join("\n");
    expect(parseRunResult(out)).toEqual({
      scraper: "analyze",
      status: "skipped",
      exit_code: 0,
      skip_reason: "ANTHROPIC_API_KEY not set",
      message: "ANTHROPIC_API_KEY not set",
      recorded: true,
      counts: null,
    });
  });

  it("reads the row counts when present and valid", () => {
    const counts = { inserted: 1, updated: 2, unchanged: 3, skipped: 4, failed: 5 };
    const line = (c: unknown) =>
      `UFC_RUN_RESULT ${JSON.stringify({ scraper: "events", status: "partial", recorded: false, counts: c })}`;
    expect(parseRunResult(line(counts))).toMatchObject({ recorded: false, counts });
    expect(parseRunResult(line({ ...counts, failed: -1 }))?.counts).toBeNull();
    expect(parseRunResult(line({ inserted: 1 }))?.counts).toBeNull();
    expect(parseRunResult(line("nope"))?.counts).toBeNull();
  });

  it("ignores missing, malformed and unknown-status lines", () => {
    expect(parseRunResult("")).toBeNull();
    expect(parseRunResult(undefined)).toBeNull();
    expect(parseRunResult("UFC_RUN_RESULT {nope")).toBeNull();
    expect(parseRunResult('UFC_RUN_RESULT {"status": "weird"}')).toBeNull();
    expect(parseRunResult('log line\r\nUFC_RUN_RESULT {"scraper":"events","status":"partial"}\r\n')?.status).toBe("partial");
  });
});

describe("stripRunResult", () => {
  it("drops result lines and keeps the rest", () => {
    const text = 'ERROR boom\nUFC_RUN_RESULT {"status": "failed"}\nlast';
    expect(stripRunResult(text)).toBe("ERROR boom\nlast");
    expect(stripRunResult(undefined)).toBe("");
  });
});
