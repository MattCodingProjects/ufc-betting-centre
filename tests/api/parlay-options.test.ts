import Database from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";
import { normalizeSelection } from "@/lib/odds";
import { openRawDb, setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";

const dbFile = setupSeededDb();

interface Market {
  id: string;
  category: string;
  label: string;
  confidence: number;
  source: string;
}
interface FightSides {
  fighterAId: number;
  fighterAName: string;
  fighterBId: number;
  fighterBName: string;
}
interface FightOptions {
  fightId: number;
  eventId: number;
  markets: Market[];
}

describe("GET /api/parlay/options", () => {
  it("lists only current fights that have markets", async () => {
    const { GET } = await import("@/app/api/parlay/options/route");
    const res = await callRoute<FightOptions[]>(GET, "/api/parlay/options");
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);

    const raw = openRawDb(dbFile());
    try {
      const current = new Set(
        (
          raw.prepare("SELECT id FROM events WHERE date >= date('now', '-1 day')").all() as { id: number }[]
        ).map((r) => r.id)
      );
      for (const f of res.body) {
        expect(current.has(f.eventId)).toBe(true);
        expect(f.markets.length).toBeGreaterThan(0);
      }
    } finally {
      raw.close();
    }
  });

  it("includes an inverse market with complementary confidence for invertible picks", async () => {
    const { GET } = await import("@/app/api/parlay/options/route");
    const res = await callRoute<FightOptions[]>(GET, "/api/parlay/options");
    const markets = res.body.flatMap((f) => f.markets);
    const inverses = markets.filter((m) => m.id.endsWith("-inv"));
    expect(inverses.length).toBeGreaterThan(0);

    const byId = new Map(markets.map((m) => [m.id, m]));
    for (const inv of inverses) {
      const base = byId.get(inv.id.slice(0, -"-inv".length));
      expect(base, `base market for ${inv.id}`).toBeDefined();
      expect(inv.category).toBe(base!.category);
      expect(inv.source).toBe("Inverse of Claude recommendation");
      expect(inv.label).not.toBe(base!.label);
      expect(inv.confidence).toBeCloseTo(Math.max(0.01, Math.min(0.99, 1 - base!.confidence)), 10);
    }
  });

  it("offers no inverse for combined or method picks", async () => {
    const { GET } = await import("@/app/api/parlay/options/route");
    const { parsePick } = await import("@/lib/parlay");
    const res = await callRoute<(FightOptions & FightSides)[]>(GET, "/api/parlay/options");
    const recs = res.body.flatMap((f) =>
      f.markets.filter((m) => /^rec-\d+$/.test(m.id)).map((m) => ({ f, m, pick: parsePick({ label: m.label }, f) }))
    );
    const combined = recs.filter((r) => r.pick?.kind === "all" || r.pick?.kind === "method");
    // The seed has combined "X ML + Over 1.5 rounds" picks; none may get an inverse.
    expect(combined.some((r) => r.pick?.kind === "all")).toBe(true);
    for (const { f, m } of combined) {
      expect(f.markets.find((x) => x.id === `${m.id}-inv`), `inverse of ${m.label}`).toBeUndefined();
    }
    for (const inv of res.body.flatMap((f) => f.markets.filter((m) => m.id.endsWith("-inv")).map((m) => ({ f, m })))) {
      const pick = parsePick({ label: inv.m.label }, inv.f);
      expect(pick?.kind === "rounds" || pick?.kind === "distance", inv.m.label).toBe(true);
    }
  });

  it("gives each fight its scheduled rounds (5 for title bouts and main events)", async () => {
    const { GET } = await import("@/app/api/parlay/options/route");
    const res = await callRoute<(FightOptions & { scheduledRounds: number })[]>(
      GET,
      "/api/parlay/options"
    );
    const byId = new Map(res.body.map((f) => [f.fightId, f.scheduledRounds]));
    expect(byId.get(1)).toBe(5); // Lightweight Title Bout, main event of event 1
    expect(byId.get(2)).toBe(3);
    const raw = openRawDb(dbFile());
    try {
      const rows = raw
        .prepare(
          `SELECT f.id, f.weight_class, f.bout_order,
             (SELECT MAX(x.bout_order) FROM fights x WHERE x.event_id = f.event_id) AS top
           FROM fights f`
        )
        .all() as { id: number; weight_class: string; bout_order: number; top: number }[];
      const expected = new Map(rows.map((r) => [r.id, /title/i.test(r.weight_class) || r.bout_order === r.top ? 5 : 3]));
      for (const f of res.body) expect(f.scheduledRounds, `fight ${f.fightId}`).toBe(expected.get(f.fightId));
    } finally {
      raw.close();
    }
  });

  it("offers both moneyline sides for analysed fights", async () => {
    const { GET } = await import("@/app/api/parlay/options/route");
    const res = await callRoute<FightOptions[]>(GET, "/api/parlay/options");
    const fight1 = res.body.find((f) => f.fightId === 1);
    expect(fight1).toBeDefined();
    const ml = fight1!.markets.filter((m) => m.id.startsWith("ml-"));
    expect(ml).toHaveLength(2);
    for (const m of ml) {
      expect(m.category).toBe("MONEYLINE");
      expect(m.source).toBe("AI win probability");
    }
  });
});

describe("GET /api/parlay/options duplicates", () => {
  it("lists each moneyline side once, even when Claude recommends it", async () => {
    const { GET } = await import("@/app/api/parlay/options/route");
    const { parsePick } = await import("@/lib/parlay");
    const res = await callRoute<(FightOptions & FightSides)[]>(GET, "/api/parlay/options");
    const raw = openRawDb(dbFile());
    let recMl: number;
    try {
      // The seed recommends the AI's moneyline side on every analysed fight.
      recMl = (
        raw.prepare("SELECT COUNT(*) AS n FROM recommended_bets WHERE bet_type = 'moneyline'").get() as { n: number }
      ).n;
    } finally {
      raw.close();
    }
    expect(recMl).toBeGreaterThan(0);
    for (const f of res.body) {
      const keys = f.markets.map((m) => {
        const pick = parsePick({ marketId: m.id, label: m.label }, f);
        return pick ? JSON.stringify(pick) : m.label.toLowerCase();
      });
      expect(new Set(keys).size, `fight ${f.fightId}: ${f.markets.map((m) => m.label).join(", ")}`).toBe(keys.length);
      const ml = f.markets.filter((m) => {
        const pick = parsePick({ marketId: m.id, label: m.label }, f);
        return pick?.kind === "moneyline";
      });
      expect(ml.length).toBeLessThanOrEqual(2);
    }
    const fight1 = res.body.find((f) => f.fightId === 1)!;
    expect(fight1.markets.filter((m) => /to win$/i.test(m.label)).map((m) => m.id)).toEqual(["ml-29", "ml-27"]);
  });
});

describe("GET /api/parlay/options prices", () => {
  interface PricedMarket extends Market {
    selection: string;
    fighterId: number | null;
    price: { decimal: number; source: string; book: string | null; capturedAt: string } | null;
  }
  interface PricedFight {
    fightId: number;
    fighterAId: number;
    fighterBId: number;
    markets: PricedMarket[];
  }

  it("keys every market by its odds selection", async () => {
    const { GET } = await import("@/app/api/parlay/options/route");
    const res = await callRoute<PricedFight[]>(GET, "/api/parlay/options");
    expect(res.headers.get("cache-control")).toBe("no-store");
    for (const f of res.body) {
      for (const m of f.markets) {
        const ml = m.id.match(/^ml-(\d+)$/);
        if (ml) {
          expect(m.selection).toBe(`ml:${ml[1]}`);
          expect(m.fighterId).toBe(Number(ml[1]));
        } else {
          expect(m.selection).toBe(normalizeSelection(m.label));
        }
      }
    }
  });

  it("attaches the latest price per selection (captured_at, then id)", async () => {
    const { GET } = await import("@/app/api/parlay/options/route");
    const raw = openRawDb(dbFile());
    let expected: { fight_id: number; selection: string; odds_decimal: number }[];
    try {
      expected = raw
        .prepare(
          `SELECT o.fight_id, o.selection, o.odds_decimal FROM odds_snapshots o
           WHERE NOT EXISTS (
             SELECT 1 FROM odds_snapshots n
             WHERE n.fight_id = o.fight_id AND n.selection = o.selection
               AND (n.captured_at > o.captured_at OR (n.captured_at = o.captured_at AND n.id > o.id))
           )`
        )
        .all() as typeof expected;
    } finally {
      raw.close();
    }
    const latest = new Map(expected.map((r) => [`${r.fight_id}|${r.selection}`, r.odds_decimal]));

    const res = await callRoute<PricedFight[]>(GET, "/api/parlay/options");
    let priced = 0;
    for (const f of res.body) {
      for (const m of f.markets) {
        const want = latest.get(`${f.fightId}|${m.selection}`);
        if (want === undefined) {
          expect(m.price).toBeNull();
        } else {
          priced++;
          expect(m.price?.decimal).toBe(want);
          expect(m.price?.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
        }
      }
    }
    expect(priced).toBeGreaterThan(0);
  });

  it("prefers the newest snapshot, breaking captured_at ties by id", async () => {
    const { GET } = await import("@/app/api/parlay/options/route");
    const db = new Database(dbFile());
    try {
      const ins = db.prepare(
        `INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label, odds_decimal, source, captured_at)
         VALUES (1, 'moneyline', 'ml:29', 29, 'Isidor Halvorsen', ?, 'manual', '2099-01-01 00:00:00')`
      );
      ins.run(1.11);
      ins.run(1.22);
    } finally {
      db.close();
    }
    const res = await callRoute<PricedFight[]>(GET, "/api/parlay/options");
    const m = res.body.find((f) => f.fightId === 1)!.markets.find((x) => x.id === "ml-29")!;
    expect(m.price).toMatchObject({ decimal: 1.22, source: "manual", capturedAt: "2099-01-01T00:00:00Z" });
  });
});

describe("GET /api/parlay/options errors", () => {
  it("answers an unexpected failure with a no-store 500", async () => {
    const { GET } = await import("@/app/api/parlay/options/route");
    const db = new Database(dbFile());
    try {
      db.exec("DROP TABLE odds_snapshots");
    } finally {
      db.close();
    }
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await callRoute<{ error: string }>(GET, "/api/parlay/options");
      expect(res.status).toBe(500);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.body).toEqual({ error: "Internal error" });
    } finally {
      spy.mockRestore();
    }
  });
});
