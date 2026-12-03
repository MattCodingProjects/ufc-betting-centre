import { describe, expect, it } from "vitest";
import { setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";
import { SLIP_STORAGE_KEY, parseStoredSlip, type ParlayFight, type SlipLeg } from "@/lib/parlay";
import { SLIP_CHANGE_EVENT, addLeg, addToParlay, findMarket, legFromMarket, readSlip } from "@/lib/slipStore";

setupSeededDb();

/** In-memory Storage. */
class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(k: string) {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
}

/** fetch() against the real options route on the test database copy. */
const fetchImpl = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (!url.startsWith("/api/parlay/options")) throw new Error(`unexpected fetch ${url}`);
  const { GET } = await import("@/app/api/parlay/options/route");
  return (await callRoute(GET, url)).response;
}) as typeof fetch;

async function options(): Promise<ParlayFight[]> {
  const { GET } = await import("@/app/api/parlay/options/route");
  return (await callRoute<ParlayFight[]>(GET, "/api/parlay/options")).body;
}

/** The parlay page's ADD (src/app/parlay/page.tsx addLeg), field for field. */
function pageLeg(selectedFight: ParlayFight, marketId: string): SlipLeg {
  const market = selectedFight.markets.find((m) => m.id === marketId)!;
  return {
    legId: `${selectedFight.fightId}-${market.id}`,
    fightId: selectedFight.fightId,
    matchup: `${selectedFight.fighterAName} vs ${selectedFight.fighterBName}`,
    eventName: selectedFight.eventName,
    marketId: market.id,
    category: market.category,
    label: market.label,
    confidence: market.confidence,
    selection: market.selection,
    odds: market.price?.decimal ?? null,
  };
}

describe("slipStore", () => {
  it("builds the same leg as the parlay page, and it survives parseStoredSlip", async () => {
    const fights = await options();
    const f = fights.find((x) => x.fightId === 1)!;
    for (const m of f.markets) {
      const leg = legFromMarket(f, m);
      expect(leg).toEqual(pageLeg(f, m.id));
      expect(parseStoredSlip(JSON.stringify([leg]))).toEqual([leg]);
    }
  });

  it("finds a recommended 'X to win' as the moneyline market the options list keeps", async () => {
    const f = (await options()).find((x) => x.fightId === 1)!;
    const ml = findMarket(f, { marketId: `ml-${f.fighterAId}`, label: `${f.fighterAName} to win` })!;
    expect(ml.id).toBe(`ml-${f.fighterAId}`);
    const rec = findMarket(f, { label: `${f.fighterAName} to win` })!;
    expect(rec.selection).toBe(`ml:${f.fighterAId}`);
    expect(findMarket(f, { label: "Wins by DQ in round 9" })).toBeNull();
  });

  it("adds a leg, refuses a duplicate and a contradiction, and notifies the page", async () => {
    const storage = new MemoryStorage() as unknown as Storage;
    const events: string[] = [];
    const target = new EventTarget();
    const g = globalThis as unknown as { window?: unknown };
    const hadWindow = "window" in g;
    const prevWindow = g.window;
    g.window = {
      localStorage: storage,
      dispatchEvent: (e: Event) => {
        events.push(e.type);
        return target.dispatchEvent(e);
      },
    };
    try {
      const f = (await options()).find((x) => x.fightId === 1)!;
      const a = await addToParlay({ fightId: 1, marketId: `ml-${f.fighterAId}`, label: `${f.fighterAName} to win` }, { fetchImpl, storage });
      expect(a.ok).toBe(true);
      if (a.ok) expect(a.message).toBe("ADDED TO THE PARLAY SLIP AS LEG 01.");
      expect(events).toEqual([SLIP_CHANGE_EVENT]);
      const stored = parseStoredSlip(storage.getItem(SLIP_STORAGE_KEY));
      expect(stored).toEqual([pageLeg(f, `ml-${f.fighterAId}`)]);

      // Claude's "A to win" is the same bet.
      const dup = await addToParlay({ fightId: 1, label: `${f.fighterAName} to win` }, { fetchImpl, storage });
      expect(dup).toMatchObject({ ok: false, reason: "duplicate" });
      expect(dup.message).toContain("LEG 01");

      // The other side cannot win together with it.
      const other = await addToParlay({ fightId: 1, marketId: `ml-${f.fighterBId}`, label: `${f.fighterBName} to win` }, { fetchImpl, storage });
      expect(other).toMatchObject({ ok: false, reason: "contradiction" });
      expect(other.message).toMatch(/^BLOCKED: .* CANNOT WIN TOGETHER WITH LEG 01/);

      expect(readSlip(storage)).toHaveLength(1);
      expect(events).toHaveLength(1);

      const none = await addToParlay({ fightId: 999999, label: "Anyone to win" }, { fetchImpl, storage });
      expect(none).toMatchObject({ ok: false, reason: "unavailable" });
    } finally {
      if (hadWindow) g.window = prevWindow;
      else delete g.window;
    }
  });

  it("keeps a slip written by the parlay page and appends to it", async () => {
    const fights = await options();
    const f1 = fights.find((x) => x.fightId === 1)!;
    const f2 = fights.find((x) => x.fightId !== 1 && x.markets.length > 0)!;
    const existing = [pageLeg(f2, f2.markets[0].id)];
    const { outcome, slip } = addLeg(existing, f1, f1.markets[0]);
    expect(outcome.ok).toBe(true);
    expect(slip).toEqual([...existing, pageLeg(f1, f1.markets[0].id)]);
    if (outcome.ok) expect(outcome.legNumber).toBe(2);
  });

  it("reports a failed options request", async () => {
    const storage = new MemoryStorage() as unknown as Storage;
    const failing = (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch;
    const res = await addToParlay({ fightId: 1, label: "x to win" }, { fetchImpl: failing, storage });
    expect(res).toMatchObject({ ok: false, reason: "error" });
    expect(storage.getItem(SLIP_STORAGE_KEY)).toBeNull();
  });
});
