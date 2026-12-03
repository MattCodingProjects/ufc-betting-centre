import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  americanToDecimal,
  assess,
  capturedAtMs,
  decimalToAmerican,
  devig2,
  devigBlocker,
  edge,
  edgePoints,
  edgeTier,
  edgeTone,
  ev,
  formatEdgePoints,
  formatOdds,
  isValueSpot,
  impliedProb,
  kelly,
  normalizeSelection,
  overround2,
  parseOddsInput,
  stake,
  type PriceQuote,
} from "./odds";

const SIZING = { bankroll: 1000, kellyFraction: 0.25, maxStakePct: 0.05 };

const AT = "2026-12-02T22:39:19Z";
/** A DemoBook price captured at AT, unless overridden. */
function q(odds: number, over: Partial<PriceQuote> = {}): PriceQuote {
  return { odds, source: "demo", book: "DemoBook", capturedAt: AT, ...over };
}

describe("americanToDecimal / decimalToAmerican", () => {
  it("converts the plan's reference prices", () => {
    expect(americanToDecimal(150)).toBeCloseTo(2.5, 10);
    expect(americanToDecimal(-200)).toBeCloseTo(1.5, 10);
    expect(americanToDecimal(100)).toBe(2);
    expect(americanToDecimal(-100)).toBe(2);
    expect(decimalToAmerican(2.5)).toBe(150);
    expect(decimalToAmerican(1.5)).toBe(-200);
    expect(decimalToAmerican(2)).toBe(100);
    expect(decimalToAmerican(1.91)).toBe(-110);
  });

  it("rejects values that are not American odds", () => {
    expect(americanToDecimal(50)).toBeNaN();
    expect(americanToDecimal(-99)).toBeNaN();
    expect(americanToDecimal(Number.NaN)).toBeNaN();
    expect(decimalToAmerican(1)).toBeNaN();
    expect(decimalToAmerican(0.5)).toBeNaN();
  });

  it("round trips through formatOdds", () => {
    expect(formatOdds(2.75, "american")).toBe("+175");
    expect(formatOdds(1.5, "american")).toBe("-200");
    expect(formatOdds(2.75, "decimal")).toBe("2.75");
    expect(formatOdds(Number.NaN, "american")).toBe("N/A");
  });
});

describe("parseOddsInput", () => {
  it("parses American, decimal and evens", () => {
    expect(parseOddsInput("+150")).toEqual({ decimal: 2.5, format: "american" });
    expect(parseOddsInput("-200")).toEqual({ decimal: 1.5, format: "american" });
    expect(parseOddsInput(" +175 ")).toEqual({ decimal: 2.75, format: "american" });
    expect(parseOddsInput("2.5")).toEqual({ decimal: 2.5, format: "decimal" });
    expect(parseOddsInput("1.91")).toEqual({ decimal: 1.91, format: "decimal" });
    expect(parseOddsInput("3")).toEqual({ decimal: 3, format: "decimal" });
    expect(parseOddsInput("150")).toEqual({ decimal: 2.5, format: "american" });
    expect(parseOddsInput("even")).toEqual({ decimal: 2, format: "american" });
    expect(parseOddsInput("-110")?.decimal).toBeCloseTo(1.9091, 4);
  });

  it("rejects junk and out of range prices", () => {
    for (const bad of ["", "   ", "abc", "+", "1.0", "1", "0.5", "+50", "-99", "1002.5", "2,5", "1e3", "--200", "+1000000"]) {
      expect(parseOddsInput(bad), bad).toBeNull();
    }
    expect(parseOddsInput("1.01")).toEqual({ decimal: 1.01, format: "decimal" });
    expect(parseOddsInput("1001.0")).toEqual({ decimal: 1001, format: "decimal" });
    expect(parseOddsInput("-10000")).toEqual({ decimal: 1.01, format: "american" });
  });
});

describe("probabilities, edge, EV", () => {
  it("de-vigs a two-way market proportionally", () => {
    expect(devig2(1.91, 1.91)).toBeCloseTo(0.5, 12);
    expect(impliedProb(2)).toBe(0.5);
    const pA = devig2(1.5, 2.6);
    expect(pA + devig2(2.6, 1.5)).toBeCloseTo(1, 12);
    expect(pA).toBeLessThan(impliedProb(1.5));
    expect(overround2(1.91, 1.91)).toBeCloseTo(2 / 1.91 - 1, 12);
  });

  it("computes edge and EV", () => {
    expect(edge(0.6, 0.5)).toBeCloseTo(0.1, 12);
    expect(ev(0.6, 2)).toBeCloseTo(0.2, 12);
    expect(ev(0.4, 2)).toBeCloseTo(-0.2, 12);
  });
});

describe("kelly and stake", () => {
  it("kelly(0.6, 2.0) is 0.2 and never negative", () => {
    expect(kelly(0.6, 2)).toBeCloseTo(0.2, 12);
    expect(kelly(0.4, 2)).toBe(0);
    expect(kelly(0.5, 1)).toBe(0);
    expect(kelly(Number.NaN, 2)).toBe(0);
  });

  it("applies the Kelly fraction and the cap", () => {
    // 0.2 full Kelly, quarter = 0.05 = cap exactly.
    expect(stake(1000, 0.2)).toBe(50);
    // 0.1 full Kelly, quarter = 0.025.
    expect(stake(1000, 0.1)).toBe(25);
    // Capped at 5%.
    expect(stake(1000, 0.8)).toBe(50);
    expect(stake(500, 0.8)).toBe(25);
    expect(stake(1000, 0.8, 0.5, 0.1)).toBe(100);
    // Floors to cents.
    expect(stake(1000, 0.0123)).toBe(3.07);
  });

  it("returns 0 for invalid inputs", () => {
    expect(stake(0, 0.2)).toBe(0);
    expect(stake(-100, 0.2)).toBe(0);
    expect(stake(1000, 0)).toBe(0);
    expect(stake(1000, 0.2, 0)).toBe(0);
    expect(stake(Number.NaN, 0.2)).toBe(0);
  });
});

describe("assess", () => {
  it("recommends a capped stake when the model beats the price", () => {
    const a = assess(0.6, q(2.2), SIZING, q(1.7))!;
    expect(a.devigged).toBe(true);
    expect(a.vigNote).toBeNull();
    expect(a.pMarket).toBeCloseTo(devig2(2.2, 1.7), 12);
    expect(a.edge).toBeGreaterThan(0);
    expect(a.ev).toBeCloseTo(0.32, 12);
    expect(a.stake).toBe(50);
    expect(a.noBet).toBeNull();
    expect(assess(0.6, q(2.2), { ...SIZING, bankroll: 500 }, q(1.7))!.stake).toBe(25);
    // Below the cap the stake is quarter Kelly: 0.25 * (0.55 * 2.0 - 1) / 1 = 0.025.
    expect(assess(0.55, q(2), SIZING, q(1.95))!.stake).toBe(25);
  });

  it("says NO BET when the edge is not positive", () => {
    // Demo fight 1: model 0.80 vs fair ~0.816.
    const a = assess(0.8, q(1.17), SIZING, q(5.19))!;
    expect(a.devigged).toBe(true);
    expect(a.edge).toBeLessThan(0);
    expect(a.stake).toBe(0);
    expect(a.noBet).toBe("NO EDGE");
    expect(assess(0.5, 2, SIZING)!.noBet).toBe("NO EDGE");
  });

  it("measures against the price when the model beats the fair price but not the vig", () => {
    // Fair 0.5 after de-vig, model 0.51, but the price 1.91 pays less than evens.
    const a = assess(0.51, q(1.91), SIZING, q(1.91))!;
    expect(a.ev).toBeLessThan(0);
    expect(a.devigged).toBe(false);
    expect(a.vigNote).toBe("VIG EXCEEDS MODEL EDGE");
    expect(a.pMarket).toBeCloseTo(1 / 1.91, 12);
    expect(a.edge).toBeCloseTo(0.51 - 1 / 1.91, 12);
    expect(a.edge).toBeLessThanOrEqual(0);
    expect(a.noBet).toBe("NO EDGE");
    expect(a.stake).toBe(0);
  });

  it("does not de-vig prices that sum under 100%", () => {
    // Two DemoBook prices at the same time that sum under 100%.
    const a = assess(0.2, q(5.19), SIZING, q(2.75))!;
    expect(a.devigged).toBe(false);
    expect(a.vigNote).toBe("PRICES SUM UNDER 100%");
    expect(a.pMarket).toBeCloseTo(1 / 5.19, 12);
    expect(a.edge).toBeGreaterThan(0);
    expect(a.noBet).toBeNull();
    expect(a.stake).toBeGreaterThan(0);
  });

  it("never de-vigs a hand-entered price against a book price (QA bug 1)", () => {
    // Northcott typed at +150 against Halvorsen's DemoBook -588 (1.17), model 0.80.
    const northcott = q(2.5, { source: "manual", book: null, capturedAt: "2026-12-03T00:10:00Z" });
    const halvorsen = assess(0.8, q(1.17), SIZING, northcott)!;
    expect(halvorsen.devigged).toBe(false);
    expect(halvorsen.vigNote).toBe("DIFFERENT SOURCES");
    expect(halvorsen.pMarket).toBeCloseTo(1 / 1.17, 12);
    expect(halvorsen.ev).toBeLessThan(0);
    expect(halvorsen.edge).toBeLessThan(0);
    expect(halvorsen.noBet).toBe("NO EDGE");
    const n = assess(0.2, northcott, SIZING, q(1.17))!;
    expect(n.devigged).toBe(false);
    expect(n.pMarket).toBeCloseTo(0.4, 12);
  });

  it("de-vigs only the same source and book within an hour", () => {
    expect(devigBlocker(q(1.9), q(1.9))).toBeNull();
    expect(devigBlocker(q(1.9), q(1.9, { book: " demobook " }))).toBeNull();
    expect(devigBlocker(q(1.9), q(1.9, { book: "OtherBook" }))).toBe("DIFFERENT SOURCES");
    expect(devigBlocker(q(1.9), q(1.9, { source: "betmma" }))).toBe("DIFFERENT SOURCES");
    expect(devigBlocker(q(1.9, { book: null }), q(1.9))).toBe("DIFFERENT SOURCES");
    // Two hand-entered prices with no book, ten minutes apart: one market.
    const m = { source: "manual", book: null };
    expect(devigBlocker(q(1.9, { ...m, capturedAt: "2026-12-02 22:00:00" }), q(1.9, { ...m, capturedAt: "2026-12-02T22:10:00Z" }))).toBeNull();
    // Exactly an hour apart is still allowed; a second more is not.
    expect(devigBlocker(q(1.9), q(1.9, { capturedAt: "2026-12-02T23:39:19Z" }))).toBeNull();
    expect(devigBlocker(q(1.9), q(1.9, { capturedAt: "2026-12-02T23:39:20Z" }))).toBe("PRICES TOO FAR APART");
    expect(devigBlocker(q(1.9), q(1.9, { capturedAt: "not a date" }))).toBe("PRICES TOO FAR APART");
    expect(devigBlocker(q(1.9), null)).toBe("ONE SIDE PRICED");
    expect(devigBlocker(q(3), q(3))).toBe("PRICES SUM UNDER 100%");
  });

  it("never de-vigs a bare decimal and notes a missing other side", () => {
    expect(assess(0.6, 2.2, SIZING, q(1.7))!.vigNote).toBe("DIFFERENT SOURCES");
    expect(assess(0.6, q(2.2), SIZING, null)!.vigNote).toBe("ONE SIDE PRICED");
    expect(assess(0.6, q(2.2), SIZING)!.vigNote).toBeNull();
  });

  it("says NO BET without a model probability and null without a price", () => {
    const a = assess(null, 2.5, SIZING)!;
    expect(a.noBet).toBe("NO MODEL PROBABILITY");
    expect(a.edge).toBeNull();
    expect(a.devigged).toBe(false);
    expect(a.pMarket).toBeCloseTo(0.4, 12);
    expect(assess(0.6, null, SIZING)).toBeNull();
  });

  it("never gives a positive edge or a value spot when EV is not positive", () => {
    // Sweep models, prices, opposing prices and sources.
    const opps: (PriceQuote | null | undefined)[] = [undefined, null];
    for (const o of [1.05, 1.3, 1.6, 1.91, 2.2, 3, 5.19, 12]) {
      opps.push(q(o), q(o, { source: "manual", book: null }), q(o, { capturedAt: "2026-12-01T00:00:00Z" }));
    }
    let checked = 0;
    for (let p = 0.02; p < 1; p += 0.03) {
      for (const d of [1.03, 1.17, 1.5, 1.91, 2, 2.5, 3.4, 5.19, 9, 21]) {
        for (const side of [q(d), q(d, { source: "manual", book: null })]) {
          for (const opp of opps) {
            const a = assess(p, side, SIZING, opp)!;
            if (a.ev! <= 0) {
              expect(a.edge!).toBeLessThanOrEqual(0);
              expect(a.noBet).not.toBeNull();
              expect(isValueSpot(a.edge, a.ev)).toBe(false);
              expect(edgeTier(a.edge)).not.toBe("positive");
              checked++;
            }
            if (a.edge! > 0) expect(a.ev!).toBeGreaterThan(0);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe("edge display", () => {
  it("rounds to whole points, one decimal under a point", () => {
    expect(formatEdgePoints(0.1399)).toBe("+14");
    expect(formatEdgePoints(0.064)).toBe("+6");
    expect(formatEdgePoints(0.0199)).toBe("+2");
    expect(formatEdgePoints(0.015)).toBe("+2");
    expect(formatEdgePoints(0.0149)).toBe("+1");
    expect(formatEdgePoints(0.004)).toBe("+0.4");
    expect(formatEdgePoints(0.0096)).toBe("+1");
    expect(formatEdgePoints(-0.031)).toBe("-3");
    expect(formatEdgePoints(-0.015)).toBe("-2");
    expect(formatEdgePoints(0)).toBe("0");
    expect(formatEdgePoints(0.0004)).toBe("0");
    expect(edgePoints(-0.016)).toBe(-2);
  });

  it("colours and counts by the shown number", () => {
    expect(edgeTier(0.0199)).toBe("positive");
    expect(edgeTier(0.0149)).toBe("neutral");
    expect(edgeTier(-0.0149)).toBe("neutral");
    expect(edgeTier(-0.015)).toBe("negative");
    expect(edgeTier(null)).toBe("none");
    expect(isValueSpot(0.0199, 0.01)).toBe(true);
    expect(isValueSpot(0.0199, 0)).toBe(false);
    expect(isValueSpot(0.0149, 0.05)).toBe(false);
  });

  it("gives every edge its colour from the shown number: teal from +2, red from -2, gray between", () => {
    expect(edgeTone(0.015)).toBe("text-ufc-teal");
    expect(edgeTone(0.0149)).toBe("text-ufc-gray-1");
    expect(edgeTone(0.004)).toBe("text-ufc-gray-1");
    expect(edgeTone(-0.0149)).toBe("text-ufc-gray-1");
    expect(edgeTone(-0.015)).toBe("text-ufc-red");
    expect(edgeTone(null)).toBe("text-ufc-gray-2");
  });

  it("reads SQLite and ISO capture times as UTC", () => {
    expect(capturedAtMs("2026-12-02 22:39:19")).toBe(Date.parse(AT));
    expect(capturedAtMs(AT)).toBe(Date.parse(AT));
    expect(capturedAtMs("2026-12-02T22:39:19.500Z")).toBe(Date.parse(AT) + 500);
    expect(capturedAtMs("yesterday")).toBeNaN();
  });
});

describe("normalizeSelection", () => {
  const fixture = path.resolve(
    import.meta.dirname,
    "..",
    "..",
    "scraper",
    "tests",
    "fixtures",
    "selection_normalization.json"
  );
  const vectors = JSON.parse(fs.readFileSync(fixture, "utf-8")) as { input: string; expected: string }[];

  it("has shared vectors to check", () => {
    expect(vectors.length).toBeGreaterThan(20);
  });

  it.each(vectors.map((v) => [JSON.stringify(v.input), v.input, v.expected] as const))(
    "normalizes %s",
    (_label, input, expected) => {
      expect(normalizeSelection(input)).toBe(expected);
    }
  );
});

describe("display helpers", () => {
  it("formats money, percentages, Kelly labels and ages", async () => {
    const { formatMoney, formatSignedMoney, formatPct, kellyLabel, formatAge } = await import("./odds");
    expect(formatMoney(1000)).toBe("$1,000");
    expect(formatMoney(2.266)).toBe("$2.27");
    expect(formatSignedMoney(3.8)).toBe("+$3.80");
    expect(formatSignedMoney(-6.4)).toBe("-$6.40");
    expect(formatSignedMoney(0.001)).toBe("$0");
    expect(formatPct(0.05)).toBe("5%");
    expect(formatPct(0.8163)).toBe("81.6%");
    expect(kellyLabel(0.25)).toBe("1/4");
    expect(kellyLabel(1)).toBe("FULL");
    expect(kellyLabel(0.3)).toBe("30%");
    const now = Date.parse("2026-12-02T18:00:00Z");
    expect(formatAge("2026-12-02T17:59:40Z", now)).toBe("JUST NOW");
    // Same words as the freshness strip: MIN, never a bare M that reads as months.
    expect(formatAge("2026-12-02T17:15:00Z", now)).toBe("45 MIN AGO");
    expect(formatAge("2026-12-02 17:15:00", now)).toBe("45 MIN AGO");
    expect(formatAge("2026-12-02T16:00:00Z", now)).toBe("2 H AGO");
    expect(formatAge("2026-12-01T06:00:00Z", now)).toBe("1 D AGO");
    expect(formatAge("2026-11-27T18:00:00Z", now)).toBe("5 D AGO");
    expect(formatAge("garbage", now)).toBe("");
  });
});
