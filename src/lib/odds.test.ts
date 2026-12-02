import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  americanToDecimal,
  assess,
  decimalToAmerican,
  devig2,
  edge,
  ev,
  formatOdds,
  impliedProb,
  kelly,
  normalizeSelection,
  overround2,
  parseOddsInput,
  stake,
} from "./odds";

const SIZING = { bankroll: 1000, kellyFraction: 0.25, maxStakePct: 0.05 };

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
    const a = assess(0.6, 2.2, SIZING, 1.7)!;
    expect(a.devigged).toBe(true);
    expect(a.pMarket).toBeCloseTo(devig2(2.2, 1.7), 12);
    expect(a.edge).toBeGreaterThan(0);
    expect(a.ev).toBeCloseTo(0.32, 12);
    expect(a.stake).toBe(50);
    expect(a.noBet).toBeNull();
    expect(assess(0.6, 2.2, { ...SIZING, bankroll: 500 }, 1.7)!.stake).toBe(25);
    // Below the cap the stake is quarter Kelly: 0.25 * (0.55 * 2.0 - 1) / 1 = 0.025.
    expect(assess(0.55, 2, SIZING, 1.95)!.stake).toBe(25);
  });

  it("says NO BET when the edge is not positive", () => {
    // Demo fight 1: model 0.80 vs fair ~0.816.
    const a = assess(0.8, 1.17, SIZING, 5.19)!;
    expect(a.edge).toBeLessThan(0);
    expect(a.stake).toBe(0);
    expect(a.noBet).toBe("NO EDGE");
    expect(assess(0.5, 2, SIZING)!.noBet).toBe("NO EDGE");
  });

  it("says NO BET when there is edge over the fair price but EV is negative", () => {
    // Fair 0.5 after de-vig, model 0.51, but the price 1.91 pays less than evens.
    const a = assess(0.51, 1.91, SIZING, 1.91)!;
    expect(a.edge).toBeGreaterThan(0);
    expect(a.ev).toBeLessThan(0);
    expect(a.noBet).toBe("NEGATIVE EV");
    expect(a.stake).toBe(0);
  });

  it("does not de-vig prices that sum under 100%", () => {
    // Manual +175 on one side against a stale +419 on the other.
    const a = assess(0.2, 5.19, SIZING, 2.75)!;
    expect(a.devigged).toBe(false);
    expect(a.pMarket).toBeCloseTo(1 / 5.19, 12);
    expect(a.edge).toBeGreaterThan(0);
    expect(a.noBet).toBeNull();
    expect(a.stake).toBeGreaterThan(0);
  });

  it("says NO BET without a model probability and null without a price", () => {
    const a = assess(null, 2.5, SIZING)!;
    expect(a.noBet).toBe("NO MODEL PROBABILITY");
    expect(a.edge).toBeNull();
    expect(a.devigged).toBe(false);
    expect(a.pMarket).toBeCloseTo(0.4, 12);
    expect(assess(0.6, null, SIZING)).toBeNull();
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
    expect(formatAge("2026-12-02T17:15:00Z", now)).toBe("45M AGO");
    expect(formatAge("2026-12-02T16:00:00Z", now)).toBe("2H AGO");
    expect(formatAge("2026-11-27T18:00:00Z", now)).toBe("5D AGO");
    expect(formatAge("garbage", now)).toBe("");
  });
});
