import { describe, expect, it } from "vitest";
import { DEFAULT_BANKROLL, parseBankroll } from "./useBankroll";

describe("parseBankroll", () => {
  it("defaults to $1,000, quarter Kelly, 5% cap, American odds", () => {
    expect(DEFAULT_BANKROLL).toEqual({ bankroll: 1000, kellyFraction: 0.25, maxStakePct: 0.05, oddsFormat: "american" });
    expect(parseBankroll(null)).toEqual(DEFAULT_BANKROLL);
    expect(parseBankroll("")).toEqual(DEFAULT_BANKROLL);
    expect(parseBankroll("{oops")).toEqual(DEFAULT_BANKROLL);
    expect(parseBankroll("null")).toEqual(DEFAULT_BANKROLL);
    expect(parseBankroll("42")).toEqual(DEFAULT_BANKROLL);
  });

  it("keeps valid fields and replaces invalid ones field by field", () => {
    expect(
      parseBankroll(JSON.stringify({ bankroll: 500, kellyFraction: 0.5, maxStakePct: 0.02, oddsFormat: "decimal" }))
    ).toEqual({ bankroll: 500, kellyFraction: 0.5, maxStakePct: 0.02, oddsFormat: "decimal" });
    expect(
      parseBankroll(JSON.stringify({ bankroll: -5, kellyFraction: 3, maxStakePct: 0.5, oddsFormat: "fractional" }))
    ).toEqual(DEFAULT_BANKROLL);
    expect(parseBankroll(JSON.stringify({ bankroll: "500" })).bankroll).toBe(1000);
    expect(parseBankroll(JSON.stringify({ bankroll: 250 })).bankroll).toBe(250);
  });
});
