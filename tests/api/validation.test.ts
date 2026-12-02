import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setupSeededDb } from "../helpers/db";
import { callRoute, type RouteHandler, type RouteParams } from "../helpers/route";

/**
 * API hardening (plan item 3E): every error is `{ error }` JSON, invalid
 * parameters are 400, unknown resources 404, every JSON response (errors
 * included) carries `Cache-Control: no-store`, unknown query parameters are
 * ignored and unexpected exceptions become a 500 `{ error: "Internal error" }`
 * without details.
 */

setupSeededDb();

type Init = Parameters<typeof callRoute>[3];

async function expectError(
  handler: RouteHandler,
  url: string,
  status: number,
  params: RouteParams = {},
  init?: Init
): Promise<string> {
  const res = await callRoute<{ error: string }>(handler, url, params, init);
  expect(res.status).toBe(status);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("content-type")).toMatch(/application\/json/);
  expect(Object.keys(res.body)).toEqual(["error"]);
  expect(typeof res.body.error).toBe("string");
  expect(res.body.error.length).toBeGreaterThan(0);
  return res.body.error;
}

/** A known query string and the same plus junk parameters answer the same. */
async function expectUnknownParamsIgnored(
  handler: RouteHandler,
  url: string,
  params: RouteParams = {},
  ignore: (body: unknown) => unknown = (b) => b
) {
  const sep = url.includes("?") ? "&" : "?";
  const plain = await callRoute(handler, url, params);
  const junk = await callRoute(handler, `${url}${sep}foo=bar&limit2=-1&detail2=x&__proto__=1`, params);
  expect(plain.status).toBe(200);
  expect(junk.status).toBe(200);
  expect(plain.headers.get("cache-control")).toBe("no-store");
  expect(junk.headers.get("cache-control")).toBe("no-store");
  expect(ignore(junk.body)).toEqual(ignore(plain.body));
}

const withoutTimestamp = (b: unknown) => ({ ...(b as Record<string, unknown>), generated_at: null });

describe("GET /api/events", () => {
  it("answers no-store JSON and ignores unknown parameters", async () => {
    const { GET } = await import("@/app/api/events/route");
    await expectUnknownParamsIgnored(GET, "/api/events");
  });
});

describe("GET /api/fighters", () => {
  it("answers no-store JSON and ignores unknown parameters", async () => {
    const { GET } = await import("@/app/api/fighters/route");
    await expectUnknownParamsIgnored(GET, "/api/fighters");
  });
});

describe("GET /api/status", () => {
  it("answers no-store JSON and ignores unknown parameters", async () => {
    const { GET } = await import("@/app/api/status/route");
    await expectUnknownParamsIgnored(GET, "/api/status", {}, withoutTimestamp);
  });
});

describe("GET /api/accuracy", () => {
  it.each(["2", "yes", "TRUE", "1.0", " 1"])("rejects detail=%j with 400", async (detail) => {
    const { GET } = await import("@/app/api/accuracy/route");
    const error = await expectError(GET, `/api/accuracy?detail=${encodeURIComponent(detail)}`, 400);
    expect(error).toMatch(/^Invalid detail/);
  });

  it("ignores unknown parameters", async () => {
    const { GET } = await import("@/app/api/accuracy/route");
    await expectUnknownParamsIgnored(GET, "/api/accuracy");
    await expectUnknownParamsIgnored(GET, "/api/accuracy?detail=1");
  });
});

describe("GET /api/critics/leaderboard", () => {
  it.each(["abc", "0", "-1", "1.5", "1001", "1e2"])("rejects minPicks=%j with 400", async (minPicks) => {
    const { GET } = await import("@/app/api/critics/leaderboard/route");
    const error = await expectError(GET, `/api/critics/leaderboard?minPicks=${minPicks}`, 400);
    expect(error).toMatch(/^Invalid minPicks/);
  });

  it.each(["2026-13-01", "2026-02-30", "yesterday", "2026-1-1", "20260101"])(
    "rejects since=%j with 400",
    async (since) => {
      const { GET } = await import("@/app/api/critics/leaderboard/route");
      const error = await expectError(GET, `/api/critics/leaderboard?since=${since}`, 400);
      expect(error).toMatch(/^Invalid since/);
    }
  );

  it("ignores unknown parameters", async () => {
    const { GET } = await import("@/app/api/critics/leaderboard/route");
    await expectUnknownParamsIgnored(GET, "/api/critics/leaderboard?minPicks=1");
  });
});

describe("GET /api/predictions/[eventId]", () => {
  it.each(["abc", "0", "-1", "1.5", "01", "1e2", "", "9007199254740993"])(
    "rejects event id %j with 400",
    async (eventId) => {
      const { GET } = await import("@/app/api/predictions/[eventId]/route");
      const error = await expectError(GET, `/api/predictions/${encodeURIComponent(eventId)}`, 400, { eventId });
      expect(error).toBe("Invalid event id");
    }
  );

  it("answers 404 { error } for an unknown event", async () => {
    const { GET } = await import("@/app/api/predictions/[eventId]/route");
    const error = await expectError(GET, "/api/predictions/999999", 404, { eventId: "999999" });
    expect(error).toBe("Event not found");
  });

  it("ignores unknown parameters", async () => {
    const { GET } = await import("@/app/api/predictions/[eventId]/route");
    await expectUnknownParamsIgnored(GET, "/api/predictions/1", { eventId: "1" });
  });
});

describe("GET /api/events/archive", () => {
  it.each([
    ["limit", "0"],
    ["limit", "101"],
    ["limit", "abc"],
    ["limit", "2.5"],
    ["offset", "-1"],
    ["offset", "x"],
  ])("rejects %s=%j with 400", async (name, value) => {
    const { GET } = await import("@/app/api/events/archive/route");
    const error = await expectError(GET, `/api/events/archive?${name}=${value}`, 400);
    expect(error).toMatch(new RegExp(`^Invalid ${name}`));
  });

  it("ignores unknown parameters", async () => {
    const { GET } = await import("@/app/api/events/archive/route");
    await expectUnknownParamsIgnored(GET, "/api/events/archive?limit=1");
  });
});

describe("/api/odds", () => {
  it.each(["", "?fightId=", "?fightId=abc", "?fightId=0", "?fightId=-3", "?fightId=1.5", "?fight_id=1"])(
    "GET rejects %j with 400",
    async (query) => {
      const { GET } = await import("@/app/api/odds/route");
      const error = await expectError(GET, `/api/odds${query}`, 400);
      expect(error).toBe("Invalid fightId");
    }
  );

  it("GET answers 404 { error } for an unknown fight", async () => {
    const { GET } = await import("@/app/api/odds/route");
    expect(await expectError(GET, "/api/odds?fightId=999999", 404)).toBe("Fight not found");
  });

  it("GET ignores unknown parameters", async () => {
    const { GET } = await import("@/app/api/odds/route");
    await expectUnknownParamsIgnored(GET, "/api/odds?fightId=1");
  });

  it("POST answers { error } with no-store for bad requests", async () => {
    const { POST } = await import("@/app/api/odds/route");
    const json = { "content-type": "application/json" };
    await expectError(POST, "/api/odds", 415, {}, { method: "POST", body: "{}" });
    await expectError(POST, "/api/odds", 400, {}, { method: "POST", headers: json, body: "{" });
    await expectError(POST, "/api/odds", 400, {}, { method: "POST", headers: json, body: "[]" });
    await expectError(POST, "/api/odds", 400, {}, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ fightId: "1", market: "moneyline", odds: 2 }),
    });
    await expectError(POST, "/api/odds", 404, {}, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ fightId: 999999, market: "moneyline", fighterId: 1, odds: 2 }),
    });
    await expectError(POST, "/api/odds", 403, {}, {
      method: "POST",
      headers: { ...json, origin: "https://evil.example" },
      body: JSON.stringify({ fightId: 1, market: "moneyline", fighterId: 1, odds: 2 }),
    });
  });

  it("DELETE answers { error } with no-store for bad requests", async () => {
    const { DELETE } = await import("@/app/api/odds/route");
    expect(await expectError(DELETE, "/api/odds", 400, {}, { method: "DELETE" })).toBe("Invalid id");
    expect(await expectError(DELETE, "/api/odds?id=abc", 400, {}, { method: "DELETE" })).toBe("Invalid id");
    expect(await expectError(DELETE, "/api/odds?id=999999", 404, {}, { method: "DELETE" })).toBe(
      "Odds snapshot not found"
    );
    await expectError(DELETE, "/api/odds?id=1", 403, {}, {
      method: "DELETE",
      headers: { "sec-fetch-site": "cross-site" },
    });
  });
});

describe("POST /api/refresh", () => {
  const lock = globalThis as typeof globalThis & { __ufcRefreshRunning?: boolean };
  const ORIGINAL_PYTHON = process.env.SCRAPER_PYTHON;

  afterEach(() => {
    lock.__ufcRefreshRunning = false;
    if (ORIGINAL_PYTHON === undefined) delete process.env.SCRAPER_PYTHON;
    else process.env.SCRAPER_PYTHON = ORIGINAL_PYTHON;
  });

  it("answers 409 { error } with no-store while a run is in progress", async () => {
    const { POST } = await import("@/app/api/refresh/route");
    lock.__ufcRefreshRunning = true;
    expect(await expectError(POST, "/api/refresh", 409, {}, { method: "POST" })).toBe("Refresh already running");
  });

  it("answers 403 { error } with no-store for cross-site requests", async () => {
    const { POST } = await import("@/app/api/refresh/route");
    await expectError(POST, "/api/refresh", 403, {}, {
      method: "POST",
      headers: { origin: "https://evil.example" },
    });
  });

  it("streams events that are never cached", async () => {
    // A missing interpreter fails every step at once, without running Python.
    process.env.SCRAPER_PYTHON = path.join(process.env.UFC_TEST_TMPDIR!, "no-such-python");
    const { POST } = await import("@/app/api/refresh/route");
    const res = await callRoute<string>(POST, "/api/refresh?unknown=1", {}, { method: "POST" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const cacheControl = res.headers.get("cache-control") ?? "";
    expect(cacheControl).toMatch(/\bno-store\b/);
    expect(cacheControl).toMatch(/\bno-cache\b/);
    expect(String(res.body)).toContain('"type":"done"');
    expect(lock.__ufcRefreshRunning).toBe(false);
  });
});

describe("unexpected errors", () => {
  // Point the app at a path that cannot be opened as a database, so every
  // query throws, and check each route answers a bare 500 { error }.
  beforeAll(async () => {
    const { closeDb } = await import("@/lib/db");
    closeDb();
    process.env.UFC_DB_PATH = process.env.UFC_TEST_TMPDIR!; // a directory
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const json = { "content-type": "application/json" };
  const cases: [string, () => Promise<RouteHandler>, string, RouteParams, Init?][] = [
    ["GET /api/events", async () => (await import("@/app/api/events/route")).GET, "/api/events", {}],
    ["GET /api/fighters", async () => (await import("@/app/api/fighters/route")).GET, "/api/fighters", {}],
    ["GET /api/status", async () => (await import("@/app/api/status/route")).GET, "/api/status", {}],
    ["GET /api/accuracy", async () => (await import("@/app/api/accuracy/route")).GET, "/api/accuracy?detail=1", {}],
    [
      "GET /api/critics/leaderboard",
      async () => (await import("@/app/api/critics/leaderboard/route")).GET,
      "/api/critics/leaderboard",
      {},
    ],
    [
      "GET /api/predictions/[eventId]",
      async () => (await import("@/app/api/predictions/[eventId]/route")).GET,
      "/api/predictions/1",
      { eventId: "1" },
    ],
    [
      "GET /api/events/archive",
      async () => (await import("@/app/api/events/archive/route")).GET,
      "/api/events/archive",
      {},
    ],
    ["GET /api/odds", async () => (await import("@/app/api/odds/route")).GET, "/api/odds?fightId=1", {}],
    [
      "POST /api/odds",
      async () => (await import("@/app/api/odds/route")).POST,
      "/api/odds",
      {},
      {
        method: "POST",
        headers: json,
        body: JSON.stringify({ fightId: 1, market: "moneyline", fighterId: 1, odds: 2 }),
      },
    ],
    [
      "DELETE /api/odds",
      async () => (await import("@/app/api/odds/route")).DELETE,
      "/api/odds?id=1",
      {},
      { method: "DELETE" },
    ],
  ];

  it.each(cases)("%s answers 500 { error: \"Internal error\" } and logs the cause", async (label, load, url, params, init) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = await load();
    const res = await callRoute<{ error: string }>(handler, url, params, init);
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.body).toEqual({ error: "Internal error" });
    expect(log).toHaveBeenCalled();
    expect(String(log.mock.calls[0][0])).toContain(label);
    expect(log.mock.calls[0][1]).toBeInstanceOf(Error);
  });
});
