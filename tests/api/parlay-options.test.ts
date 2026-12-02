import { describe, expect, it } from "vitest";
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
