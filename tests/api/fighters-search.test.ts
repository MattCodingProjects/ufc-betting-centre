import Database from "better-sqlite3";
import { beforeAll, describe, expect, it } from "vitest";
import { openRawDb, setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";

/**
 * GET /api/fighters/search: accent-insensitive matching, derived weight
 * class, scope, sorts and parameter validation. Writes go to this file's
 * copy of the demo database only.
 */

const dbFile = setupSeededDb();

interface SearchFighter {
  id: number;
  name: string;
  record_wins: number;
  record_losses: number;
  weight_class: string | null;
  win_pct: number | null;
  last_fight_date: string | null;
  next_bout: { fight_id: number; event_id: number; date: string } | null;
}
interface SearchJson {
  fighters: SearchFighter[];
  total: number;
  weight_classes: { name: string; count: number }[];
}

let accentedId = 0;
let derivedId = 0;

beforeAll(() => {
  const db = new Database(dbFile());
  try {
    // A fighter with a name NFKD does not fully fold, no stored division and
    // one bout labelled as a title fight.
    accentedId = Number(
      db
        .prepare(
          `INSERT INTO fighters (name, nickname, record_wins, record_losses, record_draws, weight_class)
           VALUES ('Jan Błachowicz', 'Prince of Cieszyn', 29, 10, 1, NULL)`
        )
        .run().lastInsertRowid
    );
    const opponent = db.prepare("SELECT id FROM fighters WHERE id != ? ORDER BY id LIMIT 1").get(accentedId) as {
      id: number;
    };
    const eventId = db
      .prepare("INSERT INTO events (name, date) VALUES ('Search test card', '2020-01-01')")
      .run().lastInsertRowid;
    db.prepare(
      `INSERT INTO fights (event_id, fighter_a_id, fighter_b_id, weight_class, bout_order, winner_id)
       VALUES (?, ?, ?, 'Light Heavyweight Title Bout', 1, ?)`
    ).run(eventId, accentedId, opponent.id, accentedId);

    // A seeded fighter with its stored division cleared falls back to its latest bout.
    derivedId = 17;
    db.prepare("UPDATE fighters SET weight_class = NULL WHERE id = ?").run(derivedId);
  } finally {
    db.close();
  }
});

async function search(query: string) {
  const { GET } = await import("@/app/api/fighters/search/route");
  return callRoute<SearchJson>(GET, `/api/fighters/search${query}`);
}

async function ok(query: string): Promise<SearchJson> {
  const res = await search(query);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  return res.body;
}

describe("GET /api/fighters/search matching", () => {
  it.each(["blachowicz", "BŁACHOWICZ", "jan blach", "Błachowicz", "cieszyn"])("finds the accented fighter by %s", async (q) => {
    const body = await ok(`?q=${encodeURIComponent(q)}`);
    expect(body.fighters.map((f) => f.id)).toContain(accentedId);
  });

  it("derives the division from the latest bout label when none is stored", async () => {
    const body = await ok(`?q=blachowicz`);
    expect(body.fighters.find((f) => f.id === accentedId)?.weight_class).toBe("Light Heavyweight");

    const db = openRawDb(dbFile());
    try {
      const latest = db
        .prepare(
          `SELECT f.weight_class FROM fights f JOIN events e ON e.id = f.event_id
           WHERE ? IN (f.fighter_a_id, f.fighter_b_id) ORDER BY e.date DESC LIMIT 1`
        )
        .get(derivedId) as { weight_class: string };
      const all = await ok(`?limit=200`);
      const derived = all.fighters.find((f) => f.id === derivedId);
      expect(derived?.weight_class).toBe(latest.weight_class.replace(/( Title)? Bout$/, ""));
    } finally {
      db.close();
    }
  });

  it("filters by weight class case-insensitively and keeps chip counts per query", async () => {
    const body = await ok(`?weightClass=light%20heavyweight&limit=200`);
    expect(body.fighters.length).toBeGreaterThan(0);
    for (const f of body.fighters) expect(f.weight_class).toBe("Light Heavyweight");
    expect(body.total).toBe(body.fighters.length);

    const filtered = await ok(`?q=blachowicz&weightClass=Flyweight`);
    expect(filtered.fighters).toEqual([]);
    const lhw = filtered.weight_classes.find((c) => c.name === "Light Heavyweight");
    expect(lhw?.count).toBe(1);
    expect(filtered.weight_classes.find((c) => c.name === "Flyweight")?.count).toBe(0);
  });

  it("limits scope=upcoming to fighters on a current card", async () => {
    const all = await ok(`?limit=200`);
    const upcoming = await ok(`?scope=upcoming&limit=200`);
    expect(upcoming.total).toBeLessThan(all.total);
    expect(upcoming.fighters.every((f) => f.next_bout !== null)).toBe(true);
    expect(upcoming.fighters.map((f) => f.id)).not.toContain(accentedId);
    const f17 = upcoming.fighters.find((f) => f.id === 17);
    expect(f17?.next_bout?.event_id).toBe(1);
  });
});

describe("GET /api/fighters/search sorting and limits", () => {
  it("sorts by name by default", async () => {
    const { fighters } = await ok(`?limit=200`);
    const names = fighters.map((f) => f.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })));
  });

  it("sorts by record, win percentage and recency", async () => {
    const byRecord = (await ok(`?sort=record&limit=200`)).fighters;
    for (let i = 1; i < byRecord.length; i++) {
      expect(byRecord[i - 1].record_wins).toBeGreaterThanOrEqual(byRecord[i].record_wins);
    }
    const byPct = (await ok(`?sort=winpct&limit=200`)).fighters;
    for (let i = 1; i < byPct.length; i++) {
      expect(byPct[i - 1].win_pct ?? -1).toBeGreaterThanOrEqual(byPct[i].win_pct ?? -1);
    }
    const byRecent = (await ok(`?sort=recent&limit=200`)).fighters;
    const dates = byRecent.map((f) => f.last_fight_date);
    const firstNull = dates.indexOf(null);
    const dated = (firstNull === -1 ? dates : dates.slice(0, firstNull)) as string[];
    expect(dated).toEqual([...dated].sort().reverse());
    if (firstNull !== -1) expect(dates.slice(firstNull).every((d) => d === null)).toBe(true);
  });

  it("applies limit after counting the total", async () => {
    const body = await ok(`?limit=3`);
    expect(body.fighters).toHaveLength(3);
    expect(body.total).toBeGreaterThan(3);
  });
});

describe("GET /api/fighters/search validation", () => {
  it.each([
    ["?limit=0", "limit"],
    ["?limit=201", "limit"],
    ["?limit=abc", "limit"],
    ["?scope=past", "scope"],
    ["?sort=age", "sort"],
    [`?q=${"x".repeat(101)}`, "q"],
    [`?weightClass=${"x".repeat(61)}`, "weightClass"],
    ["?q=%01", "q"],
  ])("refuses %s", async (query, name) => {
    const res = await search(query);
    expect(res.status).toBe(400);
    expect((res.body as unknown as { error: string }).error).toContain(`Invalid ${name}`);
  });
});
