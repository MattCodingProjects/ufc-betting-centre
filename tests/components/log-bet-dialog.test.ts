import { describe, expect, it } from "vitest";
import {
  duplicateText,
  fairFor,
  findDuplicateBets,
  formatDecimalPrice,
  legFight,
  prefillText,
  priceValue,
  resolvePrice,
  selectionKey,
  stakeWarnings,
} from "@/components/LogBetDialog";
import { parseOddsInput } from "@/lib/odds";

const settings = { bankroll: 1000, kellyFraction: 0.25, maxStakePct: 0.05 };

describe("LOG BET price handling (no round trip through American)", () => {
  it("keeps a prefilled decimal exactly while its text is untouched", () => {
    const text = prefillText(1.17, "american");
    expect(text).toBe("-588");
    // Parsing the American text would give 1.1701.
    expect(parseOddsInput(text)?.decimal).toBe(1.1701);
    expect(resolvePrice(text, text, 1.17)).toBe(1.17);
    expect(resolvePrice("1.17", "1.17", 1.17)).toBe(1.17);
    expect(resolvePrice(prefillText(1.9524, "decimal"), prefillText(1.9524, "decimal"), 1.9524)).toBe(1.9524);
  });

  it("keeps a typed decimal as typed and converts American once", () => {
    expect(resolvePrice("1.95", "-588", 1.17)).toBe(1.95);
    expect(resolvePrice(" 2.5 ", "", null)).toBe(2.5);
    expect(resolvePrice("-200", "-588", 1.17)).toBe(1.5);
    expect(resolvePrice("+150", "", null)).toBe(2.5);
    expect(resolvePrice("-588", "", null)).toBe(1.1701);
  });

  it("rejects bad text and ignores an invalid prefill", () => {
    expect(resolvePrice("abc", "-588", 1.17)).toBeNull();
    expect(resolvePrice("", "", null)).toBeNull();
    expect(prefillText(null, "american")).toBe("");
    expect(prefillText(1.001, "decimal")).toBe("");
    expect(resolvePrice("", "", 1.001)).toBeNull();
  });

  it("shows the decimal with 2 to 4 places", () => {
    expect(formatDecimalPrice(2.5)).toBe("2.50");
    expect(formatDecimalPrice(1.17)).toBe("1.17");
    expect(formatDecimalPrice(1.1701)).toBe("1.1701");
    expect(formatDecimalPrice(1.955)).toBe("1.955");
    expect(formatDecimalPrice(3)).toBe("3.00");
  });
});

describe("value at the typed price", () => {
  it("recalculates implied, edge and EV for the price", () => {
    const v = priceValue(0.8, 1.95, settings, null);
    expect(v.model).toBe(0.8);
    expect(v.implied).toBeCloseTo(1 / 1.95, 10);
    expect(v.edge).toBeCloseTo(0.8 - 1 / 1.95, 10);
    expect(v.ev).toBeCloseTo(0.8 * 1.95 - 1, 10);
    expect(v.noBet).toBeNull();
    expect(v.kellyStake).toBe(50); // capped at 5% of 1000
  });

  it("says NO BET when EV is not positive, with edge of the same sign", () => {
    const v = priceValue(0.8, 1.17, settings, 0.83);
    expect(v.ev).toBeLessThan(0);
    expect(v.edge).toBeLessThan(0);
    expect(v.noBet).not.toBeNull();
    expect(v.kellyStake).toBeNull();
    expect(v.fair).toBe(0.83);
  });

  it("shows N/A inputs as null", () => {
    expect(priceValue(null, 2.0, settings, null)).toMatchObject({
      model: null,
      edge: null,
      ev: null,
      noBet: "NO MODEL PROBABILITY",
    });
    expect(priceValue(0.6, null, settings, null)).toMatchObject({ implied: null, ev: null, noBet: "NO PRICE" });
  });

  it("takes the fair probability as given, or de-vigs the book prices", () => {
    expect(fairFor(0.55, 1.8, 2.1)).toBe(0.55);
    expect(fairFor(null, 1.91, 1.91)).toBeCloseTo(0.5, 10);
    // Prices summing under 100% are not de-vigged.
    expect(fairFor(null, 2.2, 2.2)).toBeNull();
    expect(fairFor(null, null, 1.91)).toBeNull();
    expect(fairFor(1.2, null, null)).toBeNull();
  });
});

describe("stake guards", () => {
  it("warns above the Kelly cap and above the bankroll", () => {
    expect(stakeWarnings(50, settings)).toEqual({ aboveCap: null, aboveBankroll: null });
    expect(stakeWarnings(50.01, settings)).toEqual({ aboveCap: 50, aboveBankroll: null });
    expect(stakeWarnings(1000.5, settings)).toEqual({ aboveCap: 50, aboveBankroll: 1000 });
    expect(stakeWarnings(null, settings)).toEqual({ aboveCap: null, aboveBankroll: null });
  });

  it("normalizes selections the way the ledger stores them", () => {
    expect(selectionKey(5, "ml:37")).toBe("5|ml:37");
    expect(selectionKey(5, "Fight does not go the distance.")).toBe("5|bet:fight does not go the distance");
    expect(selectionKey(5, "bet:fight does not go the distance")).toBe("5|bet:fight does not go the distance");
  });

  const bet = (id: number, kind: "single" | "parlay", legs: [number, string][], status = "open") => ({
    id,
    kind,
    status: status as "open",
    stake: 40,
    odds: 2.24,
    legs: legs.map(([fightId, selection]) => ({ fightId, selection })) as never,
  });

  it("finds an identical open bet only", () => {
    const bets = [
      bet(1, "single", [[5, "bet:fight does not go the distance"]]),
      bet(2, "single", [[4, "ml:37"]]),
      bet(3, "single", [[4, "ml:37"]], "won"),
      bet(4, "parlay", [[4, "ml:37"], [2, "ml:9"]]),
    ];
    expect(findDuplicateBets([{ fightId: 5, selection: "Fight does not go the distance" }], bets).map((b) => b.id)).toEqual([1]);
    expect(findDuplicateBets([{ fightId: 4, selection: "ml:37" }], bets).map((b) => b.id)).toEqual([2]);
    expect(findDuplicateBets([{ fightId: 4, selection: "ml:33" }], bets)).toEqual([]);
    expect(
      findDuplicateBets(
        [
          { fightId: 2, selection: "ml:9" },
          { fightId: 4, selection: "ml:37" },
        ],
        bets
      ).map((b) => b.id)
    ).toEqual([4]);
    expect(duplicateText([{ stake: 40, odds: 2.24 }], "american")).toBe(
      "YOU ALREADY HAVE AN OPEN BET ON THIS ($40 AT +124). LOGGING AGAIN ADDS ANOTHER BET."
    );
  });
});

describe("matchup line", () => {
  const ctx = { fightId: 1, eventId: 1, matchup: "Isidor Halvorsen vs Quentin Northcott", eventName: "Demo Championship 3" };

  it("uses the leg's matchup, then the dialog's, then the page's fight", () => {
    expect(legFight({ fightId: 1, matchup: "A vs B" }, null, ctx)).toEqual({
      matchup: "A vs B",
      eventName: "Demo Championship 3",
      href: "/events/1/fights/1",
    });
    expect(legFight({ fightId: 1 }, "C vs D", null).matchup).toBe("C vs D");
    expect(legFight({ fightId: 1 }, null, ctx)).toMatchObject({ matchup: ctx.matchup, eventName: ctx.eventName });
  });

  it("falls back to the fight id, linked when the event is known", () => {
    expect(legFight({ fightId: 7 }, null, ctx)).toEqual({ matchup: null, eventName: null, href: null });
    expect(legFight({ fightId: 7, eventId: 2 }, null, null).href).toBe("/events/2/fights/7");
  });

  it("does not repeat an event name already in the matchup", () => {
    expect(legFight({ fightId: 1, matchup: "A vs B · Demo Championship 3" }, null, ctx).eventName).toBeNull();
  });
});
