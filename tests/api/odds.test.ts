import { describe, expect, it } from "vitest";
import { openRawDb, setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";
import type { OddsResponse } from "@/lib/odds";

const dbFile = setupSeededDb();

// Demo fight 1: fighter A 29 (favourite), fighter B 27. Fight 13 is on event 2.
const FIGHT = 1;
const A = 29;
const B = 27;

async function routes() {
  return import("@/app/api/odds/route");
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

function countRows(where = "1=1", ...args: unknown[]): number {
  const raw = openRawDb(dbFile());
  try {
    return (raw.prepare(`SELECT COUNT(*) AS n FROM odds_snapshots WHERE ${where}`).get(...args) as { n: number }).n;
  } finally {
    raw.close();
  }
}

describe("GET /api/odds", () => {
  it("returns moneyline history for both sides and bet prices", async () => {
    const { GET } = await routes();
    const res = await callRoute<OddsResponse>(GET, `/api/odds?fightId=${FIGHT}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.body.fightId).toBe(FIGHT);
    expect(Object.keys(res.body.moneyline).sort()).toEqual([String(B), String(A)].sort());

    const a = res.body.moneyline[A];
    expect(a.history.length).toBe(3);
    expect(a.open).toEqual(a.history[0]);
    expect(a.current).toEqual(a.history[2]);
    expect(a.current!.source).toBe("demo");
    expect(a.current!.book).toBe("DemoBook");
    expect(a.current!.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    const times = a.history.map((p) => p.capturedAt);
    expect(times).toEqual([...times].sort());

    expect(Object.keys(res.body.bets).every((k) => k.startsWith("bet:"))).toBe(true);
    expect(Object.keys(res.body.bets).length).toBeGreaterThan(0);
    const bet = Object.values(res.body.bets)[0];
    expect(bet.current).not.toBeNull();
  });

  it("returns empty sides for a fight without odds", async () => {
    const raw = openRawDb(dbFile());
    let fightId: number;
    try {
      fightId = (
        raw
          .prepare("SELECT id FROM fights WHERE id NOT IN (SELECT fight_id FROM odds_snapshots) ORDER BY id LIMIT 1")
          .get() as { id: number }
      ).id;
    } finally {
      raw.close();
    }
    const { GET } = await routes();
    const res = await callRoute<OddsResponse>(GET, `/api/odds?fightId=${fightId}`);
    expect(res.status).toBe(200);
    for (const line of Object.values(res.body.moneyline)) {
      expect(line.history).toEqual([]);
      expect(line.current).toBeNull();
    }
    expect(res.body.bets).toEqual({});
  });

  it("400s on a bad fightId and 404s on an unknown fight", async () => {
    const { GET } = await routes();
    expect((await callRoute(GET, "/api/odds")).status).toBe(400);
    expect((await callRoute(GET, "/api/odds?fightId=abc")).status).toBe(400);
    expect((await callRoute(GET, "/api/odds?fightId=0")).status).toBe(400);
    expect((await callRoute(GET, "/api/odds?fightId=99999")).status).toBe(404);
  });
});

describe("POST /api/odds", () => {
  it("inserts a manual moneyline price from American odds and it becomes current", async () => {
    const { POST, GET } = await routes();
    const res = await callRoute<{ id: number; odds: number; source: string; selection: string; label: string }>(
      POST,
      "/api/odds",
      {},
      post({ fightId: FIGHT, market: "moneyline", fighterId: A, odds: "+175", book: " My Book " })
    );
    expect(res.status).toBe(201);
    expect(res.body.odds).toBe(2.75);
    expect(res.body.source).toBe("manual");
    expect(res.body.selection).toBe(`ml:${A}`);
    expect(res.body.label).toBe("Isidor Halvorsen");
    expect(countRows("id = ? AND source = 'manual' AND book = 'My Book'", res.body.id)).toBe(1);

    const after = await callRoute<OddsResponse>(GET, `/api/odds?fightId=${FIGHT}`);
    expect(after.body.moneyline[A].current!.id).toBe(res.body.id);
    expect(after.body.moneyline[A].current!.odds).toBe(2.75);
    expect(after.body.moneyline[A].open!.source).toBe("demo");
  });

  it("accepts a decimal number and an ml: selection", async () => {
    const { POST } = await routes();
    const res = await callRoute<{ odds: number; fighterId: number }>(
      POST,
      "/api/odds",
      {},
      post({ fightId: FIGHT, market: "moneyline", selection: `ml:${B}`, odds: 4.5 })
    );
    expect(res.status).toBe(201);
    expect(res.body.odds).toBe(4.5);
    expect(res.body.fighterId).toBe(B);
  });

  it("normalises free-text bet selections like the scraper", async () => {
    const { POST, GET } = await routes();
    const res = await callRoute<{ selection: string; label: string; market: string }>(
      POST,
      "/api/odds",
      {},
      post({ fightId: FIGHT, market: "rounds", selection: "  OVER 1.5   Rounds!! ", odds: "-150" })
    );
    expect(res.status).toBe(201);
    expect(res.body.selection).toBe("bet:over 1.5 rounds");
    expect(res.body.label).toBe("OVER 1.5 Rounds");
    const after = await callRoute<OddsResponse>(GET, `/api/odds?fightId=${FIGHT}`);
    const line = after.body.bets["bet:over 1.5 rounds"];
    expect(line.history.length).toBeGreaterThanOrEqual(2); // demo price plus this one
    expect(line.current!.source).toBe("manual");
  });

  it("rejects bad odds", async () => {
    const { POST } = await routes();
    const before = countRows();
    for (const odds of [1, 1.0, 0.5, 1002, "+50", "abc", "", null, true, [2], -3, Number.MAX_VALUE]) {
      const res = await callRoute<{ error: string }>(
        POST,
        "/api/odds",
        {},
        post({ fightId: FIGHT, market: "moneyline", fighterId: A, odds })
      );
      expect(res.status, JSON.stringify(odds)).toBe(400);
      expect(res.body.error).toMatch(/odds/);
    }
    expect(countRows()).toBe(before);
  });

  it("rejects a fighter from another fight", async () => {
    const { POST } = await routes();
    const before = countRows();
    const raw = openRawDb(dbFile());
    let foreign: number;
    try {
      foreign = (raw.prepare("SELECT fighter_a_id AS id FROM fights WHERE id = 13").get() as { id: number }).id;
    } finally {
      raw.close();
    }
    expect([A, B]).not.toContain(foreign);
    for (const body of [
      { fightId: FIGHT, market: "moneyline", fighterId: foreign, odds: 2 },
      { fightId: FIGHT, market: "moneyline", selection: `ml:${foreign}`, odds: 2 },
      { fightId: FIGHT, market: "moneyline", fighterId: A, selection: `ml:${B}`, odds: 2 },
    ]) {
      const res = await callRoute<{ error: string }>(POST, "/api/odds", {}, post(body));
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(countRows()).toBe(before);
  });

  it("404s on an unknown fight", async () => {
    const { POST } = await routes();
    const res = await callRoute<{ error: string }>(
      POST,
      "/api/odds",
      {},
      post({ fightId: 99999, market: "moneyline", fighterId: A, odds: 2 })
    );
    expect(res.status).toBe(404);
  });

  it("validates the rest of the shape", async () => {
    const { POST } = await routes();
    const before = countRows();
    const cases: unknown[] = [
      [],
      "nope",
      { market: "moneyline", fighterId: A, odds: 2 },
      { fightId: "1", market: "moneyline", fighterId: A, odds: 2 },
      { fightId: 1.5, market: "moneyline", fighterId: A, odds: 2 },
      { fightId: FIGHT, market: "props", fighterId: A, odds: 2 },
      { fightId: FIGHT, market: "moneyline", odds: 2 },
      { fightId: FIGHT, market: "method", odds: 2 },
      { fightId: FIGHT, market: "method", selection: `ml:${A}`, odds: 2 },
      { fightId: FIGHT, market: "rounds", selection: "  ...  ", odds: 2 },
      { fightId: FIGHT, market: "rounds", selection: 5, odds: 2 },
      { fightId: FIGHT, market: "rounds", selection: "x".repeat(201), odds: 2 },
      { fightId: FIGHT, market: "moneyline", fighterId: A, odds: 2, book: "b".repeat(61) },
      { fightId: FIGHT, market: "moneyline", fighterId: "29", odds: 2 },
    ];
    for (const body of cases) {
      const init = post(typeof body === "string" ? JSON.stringify(body) : body);
      const res = await callRoute(POST, "/api/odds", {}, init);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const malformed = await callRoute(POST, "/api/odds", {}, post("{not json"));
    expect(malformed.status).toBe(400);
    expect(countRows()).toBe(before);
  });

  it("refuses non-JSON content types (415)", async () => {
    const { POST } = await routes();
    const res = await callRoute(POST, "/api/odds", {}, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ fightId: FIGHT, market: "moneyline", fighterId: A, odds: 2 }),
    });
    expect(res.status).toBe(415);
  });

  it("refuses cross-origin requests (403)", async () => {
    const { POST } = await routes();
    const before = countRows();
    const body = { fightId: FIGHT, market: "moneyline", fighterId: A, odds: 2 };
    const evil = await callRoute(POST, "/api/odds", {}, post(body, { origin: "https://evil.example" }));
    expect(evil.status).toBe(403);
    const site = await callRoute(POST, "/api/odds", {}, post(body, { "sec-fetch-site": "cross-site" }));
    expect(site.status).toBe(403);
    expect(countRows()).toBe(before);
    const same = await callRoute(POST, "/api/odds", {}, post(body, { origin: "http://localhost:3000" }));
    expect(same.status).toBe(201);
  });

  it("refuses bodies over 2 KB (413)", async () => {
    const { POST } = await routes();
    const before = countRows();
    const body = JSON.stringify({ fightId: FIGHT, market: "moneyline", fighterId: A, odds: 2, pad: "x".repeat(2100) });
    const res = await callRoute(POST, "/api/odds", {}, post(body));
    expect(res.status).toBe(413);
    expect(countRows()).toBe(before);
  });
});

describe("DELETE /api/odds", () => {
  it("deletes manual rows only", async () => {
    const { POST, DELETE } = await routes();
    const created = await callRoute<{ id: number }>(
      POST,
      "/api/odds",
      {},
      post({ fightId: FIGHT, market: "moneyline", fighterId: B, odds: 6 })
    );
    expect(created.status).toBe(201);

    const raw = openRawDb(dbFile());
    let demoId: number;
    try {
      demoId = (raw.prepare("SELECT id FROM odds_snapshots WHERE source = 'demo' LIMIT 1").get() as { id: number }).id;
    } finally {
      raw.close();
    }
    const demo = await callRoute(DELETE, `/api/odds?id=${demoId}`, {}, { method: "DELETE" });
    expect(demo.status).toBe(403);
    expect(countRows("id = ?", demoId)).toBe(1);

    const cross = await callRoute(DELETE, `/api/odds?id=${created.body.id}`, {}, {
      method: "DELETE",
      headers: { origin: "https://evil.example" },
    });
    expect(cross.status).toBe(403);
    expect(countRows("id = ?", created.body.id)).toBe(1);

    const ok = await callRoute<{ deleted: number }>(DELETE, `/api/odds?id=${created.body.id}`, {}, { method: "DELETE" });
    expect(ok.status).toBe(200);
    expect(ok.body.deleted).toBe(created.body.id);
    expect(countRows("id = ?", created.body.id)).toBe(0);

    expect((await callRoute(DELETE, `/api/odds?id=${created.body.id}`, {}, { method: "DELETE" })).status).toBe(404);
    expect((await callRoute(DELETE, "/api/odds?id=x", {}, { method: "DELETE" })).status).toBe(400);
  });
});
