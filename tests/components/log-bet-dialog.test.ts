import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ValueGrid,
  edgeLabel,
  UNRELIABLE_CORRELATED,
  storedModelProbability,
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
import { devig2, parseOddsInput } from "@/lib/odds";
import { combine, correlatedFights, slipLogModel } from "@/lib/parlay";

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

describe("LOG PARLAY on a correlated slip (same-fight legs)", () => {
  // Reviewer's slip: fight 3 Calloway-Reyes ML 1.77 (AI 0.69) + "does not go the distance" 1.47 (0.75).
  const legs = [
    { fightId: 3, odds: 1.77, modelProb: 0.69, grade: "PENDING" as const },
    { fightId: 3, odds: 1.47, modelProb: 0.75, grade: "PENDING" as const },
  ];
  const combined = combine(legs);

  it("gives the dialog no model probability and marks it correlated", () => {
    // The product (0.5175 at 2.60) would show a positive edge and a Kelly stake.
    expect(priceValue(combined.probability, combined.decimal, settings, null).kellyStake).toBeGreaterThan(0);
    const model = slipLogModel(combined, correlatedFights(legs).size);
    expect(model).toEqual({ modelProbability: null, correlated: true });
    // Different fights: the combined probability as before.
    const apart = [legs[0], { ...legs[1], fightId: 4 }];
    expect(slipLogModel(combine(apart), correlatedFights(apart).size)).toEqual({
      modelProbability: combine(apart).probability,
      correlated: false,
    });
  });

  it("shows model, edge and EV as unreliable, NO BET (CORRELATED LEGS), and stores no model probability", () => {
    const v = priceValue(combined.probability, combined.decimal, settings, null, true);
    expect(v).toMatchObject({ model: null, edge: null, ev: null, kellyStake: null, noBet: "CORRELATED LEGS", correlated: true });
    expect(v.implied).toBeCloseTo(1 / (1.77 * 1.47), 10);
    expect(storedModelProbability(combined.probability, true)).toBeNull();
    expect(storedModelProbability(0.5, false)).toBe(0.5);
    expect(storedModelProbability(1.2, false)).toBeNull();

    const html = renderToStaticMarkup(createElement(ValueGrid, { value: v, stake: 10, single: false })).replace(/<!-- -->/g, "");
    expect(html.match(new RegExp(UNRELIABLE_CORRELATED.replace(/[()]/g, "\\$&"), "g"))).toHaveLength(3);
    expect(html).toContain("NO BET");
    expect(html).toContain("CORRELATED LEGS");
    expect(html).not.toContain("text-ufc-teal");
    expect(html).not.toContain("KELLY AT THIS PRICE");
  });
});

describe("edge in the dialog: the app's precision and colour, de-vigged like the value panel", () => {
  const grid = (v: ReturnType<typeof priceValue>) =>
    renderToStaticMarkup(createElement(ValueGrid, { value: v, stake: 10, single: true })).replace(/<!-- -->/g, "");
  const edgeCell = (html: string) => html.match(/<span class="font-bold ([^"]*)" data-testid="log-bet-edge">([^<]+)</);

  it("shows the edge in whole points and colours it only from +2 / -2", () => {
    // 0.505 at 2.00 with no fair price: +0.5 points against implied, gray (not teal).
    const small = grid(priceValue(0.505, 2.0, settings, null));
    expect(edgeCell(small)?.slice(1)).toEqual(["text-ufc-gray-1", "+0.5 PTS"]);
    // 0.513 at 2.00: +1.3 points shown as +1, still gray.
    expect(edgeCell(grid(priceValue(0.513, 2.0, settings, null)))?.slice(1)).toEqual(["text-ufc-gray-1", "+1 PTS"]);
    // 0.52 at 2.00: +2, teal.
    expect(edgeCell(grid(priceValue(0.52, 2.0, settings, null)))?.slice(1)).toEqual(["text-ufc-teal", "+2 PTS"]);
    // 0.485 at 2.00: -1.5 shown as -2, red.
    expect(edgeCell(grid(priceValue(0.485, 2.0, settings, null)))?.slice(1)).toEqual(["text-ufc-red", "-2 PTS"]);
    expect(small).toContain("EDGE VS IMPLIED");
    expect(small).toContain("MODEL - IMPLIED");
  });

  it("uses the fair probability for a single moneyline, as the value panel does (fight 3: 0.69 at 1.77 vs 2.09)", () => {
    const fair = devig2(1.77, 2.09);
    const v = priceValue(0.69, 1.77, settings, fair);
    expect(v.devigged).toBe(true);
    expect(v.edge).toBeCloseTo(0.69 - fair, 12);
    const html = grid(v);
    // The value panel shows +15 PTS for this side; against implied it would be +13.
    expect(edgeCell(html)?.slice(1)).toEqual(["text-ufc-teal", "+15 PTS"]);
    expect(html).toContain(">EDGE</dt>");
    expect(html).toContain("MODEL - FAIR · VIG REMOVED");
    expect(edgeLabel(v).label).toBe("EDGE");
  });

  it("falls back to EDGE VS IMPLIED when the fair edge and EV at the typed price disagree", () => {
    const fair = devig2(1.77, 2.09); // 0.541
    // Model above fair, but 0.545 x 1.80 = 0.981: EV negative at the price, so against implied.
    const v = priceValue(0.545, 1.8, settings, fair);
    expect(v.ev!).toBeLessThan(0);
    expect(v.devigged).toBe(false);
    expect(v.edge!).toBeLessThanOrEqual(0);
    expect(edgeLabel(v).label).toBe("EDGE VS IMPLIED");
    // A typed price better than fair: EV positive, model under fair, so implied.
    const w = priceValue(0.53, 1.95, settings, fair);
    expect(w.ev!).toBeGreaterThan(0);
    expect(w.devigged).toBe(false);
    expect(w.edge!).toBeGreaterThan(0);
  });
});
