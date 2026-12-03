import { describe, expect, it } from "vitest";
import {
  bankrollCurve,
  betClv,
  clv,
  legStatusFromGrade,
  manualPayout,
  marketFor,
  settle,
  sqliteToIso,
  summarize,
  type BetView,
} from "./bets";

describe("settle", () => {
  it("pays stake times price on a won single", () => {
    expect(settle(10, [{ status: "won", odds: 2.5 }])).toEqual({ status: "won", payout: 25 });
  });

  it("pays nothing on a lost single", () => {
    expect(settle(10, [{ status: "lost", odds: 2.5 }])).toEqual({ status: "lost", payout: 0 });
  });

  it("returns the stake on a void single", () => {
    expect(settle(10, [{ status: "void", odds: 2.5 }])).toEqual({ status: "void", payout: 10 });
  });

  it("keeps a single open while the leg is open or manual", () => {
    expect(settle(10, [{ status: "open", odds: 2 }])).toEqual({ status: "open", payout: null });
    expect(settle(10, [{ status: "manual", odds: 2 }])).toEqual({ status: "open", payout: null });
  });

  it("multiplies parlay leg prices when every leg won", () => {
    const s = settle(20, [
      { status: "won", odds: 1.5 },
      { status: "won", odds: 2.2 },
      { status: "won", odds: 1.8 },
    ]);
    expect(s.status).toBe("won");
    expect(s.payout).toBe(118.8);
  });

  it("loses a parlay as soon as one leg lost, even with open legs", () => {
    expect(
      settle(20, [
        { status: "lost", odds: 1.5 },
        { status: "open", odds: 2.2 },
      ])
    ).toEqual({ status: "lost", payout: 0 });
  });

  it("drops void legs from a parlay (price 1.00)", () => {
    const s = settle(10, [
      { status: "won", odds: 2 },
      { status: "void", odds: 3 },
      { status: "won", odds: 1.5 },
    ]);
    expect(s).toEqual({ status: "won", payout: 30 });
  });

  it("voids a parlay whose legs are all void (NC and draw)", () => {
    expect(
      settle(10, [
        { status: "void", odds: 2 },
        { status: "void", odds: 3 },
      ])
    ).toEqual({ status: "void", payout: 10 });
  });

  it("keeps a parlay open while a leg waits", () => {
    expect(
      settle(10, [
        { status: "won", odds: 2 },
        { status: "open", odds: 3 },
      ]).status
    ).toBe("open");
  });

  it("rounds the payout to cents", () => {
    expect(settle(3.33, [{ status: "won", odds: 1.91 }]).payout).toBe(6.36);
  });

  it("keeps a bet without legs open", () => {
    expect(settle(10, [])).toEqual({ status: "open", payout: null });
  });
});

describe("manualPayout", () => {
  const legs = [
    { status: "won" as const, odds: 2 },
    { status: "void" as const, odds: 5 },
  ];
  it("follows the settled status", () => {
    expect(manualPayout("won", 10, legs)).toBe(20);
    expect(manualPayout("lost", 10, legs)).toBe(0);
    expect(manualPayout("void", 10, legs)).toBe(10);
    expect(manualPayout("open", 10, legs)).toBeNull();
  });
});

describe("legStatusFromGrade", () => {
  it("maps grades to leg statuses", () => {
    expect(legStatusFromGrade("PENDING", "won")).toBe("open");
    expect(legStatusFromGrade("WON", "open")).toBe("won");
    expect(legStatusFromGrade("LOST", "open")).toBe("lost");
    expect(legStatusFromGrade("VOID", "open")).toBe("void");
  });

  it("keeps the user's mark on a MANUAL leg", () => {
    expect(legStatusFromGrade("MANUAL", "open")).toBe("manual");
    expect(legStatusFromGrade("MANUAL", "manual")).toBe("manual");
    expect(legStatusFromGrade("MANUAL", "won")).toBe("won");
    expect(legStatusFromGrade("MANUAL", "lost")).toBe("lost");
    expect(legStatusFromGrade("MANUAL", "void")).toBe("void");
  });
});

describe("clv", () => {
  it("is taken / closing - 1", () => {
    expect(clv(2.2, 2.0)).toBeCloseTo(0.1, 10);
    expect(clv(1.8, 2.0)).toBeCloseTo(-0.1, 10);
    expect(clv(2, 2)).toBe(0);
  });

  it("is null without a valid closing price", () => {
    expect(clv(2, null)).toBeNull();
    expect(clv(2, undefined)).toBeNull();
    expect(clv(2, 1)).toBeNull();
    expect(clv(2, NaN)).toBeNull();
  });

  it("combines parlay legs as products, skipping void legs", () => {
    expect(
      betClv([
        { status: "won", odds: 2, closingOdds: 1.8 },
        { status: "void", odds: 9, closingOdds: null },
        { status: "open", odds: 1.5, closingOdds: 1.5 },
      ])
    ).toBeCloseTo((2 * 1.5) / (1.8 * 1.5) - 1, 10);
  });

  it("is null for a parlay when a live leg has no closing price", () => {
    expect(
      betClv([
        { status: "won", odds: 2, closingOdds: 1.8 },
        { status: "open", odds: 1.5, closingOdds: null },
      ])
    ).toBeNull();
    expect(betClv([{ status: "void", odds: 2, closingOdds: 2 }])).toBeNull();
  });
});

function bet(partial: Partial<BetView> & { id: number }): BetView {
  return {
    placedAt: "2026-01-01T00:00:00Z",
    kind: "single",
    stake: 10,
    odds: 2,
    modelProbability: null,
    status: "open",
    settledAt: null,
    payout: null,
    profit: null,
    note: null,
    book: null,
    clv: null,
    clvFinal: false,
    legs: [],
    ...partial,
  };
}

describe("summarize and bankrollCurve", () => {
  const bets = [
    bet({ id: 1, status: "won", stake: 10, payout: 25, settledAt: "2026-01-03T00:00:00Z", clv: 0.1, clvFinal: true }),
    bet({ id: 2, status: "lost", stake: 20, payout: 0, settledAt: "2026-01-02T00:00:00Z", clv: -0.05, clvFinal: true }),
    bet({ id: 3, status: "void", stake: 5, payout: 5, settledAt: "2026-01-04T00:00:00Z" }),
    bet({ id: 4, status: "open", stake: 7, clv: 0.5, clvFinal: false }),
  ];

  it("totals stake, profit, ROI, win rate and average CLV", () => {
    const s = summarize(bets);
    expect(s).toMatchObject({ bets: 4, open: 1, won: 1, lost: 1, void: 1, staked: 42, openStake: 7, profit: -5 });
    expect(s.roi).toBeCloseTo(-5 / 30, 10);
    expect(s.winRate).toBe(0.5);
    // Only bets whose closing line is final count toward CLV.
    expect(s.avgClv).toBeCloseTo(0.025, 10);
    expect(s.clvBets).toBe(2);
  });

  it("leaves void bets out of the average CLV", () => {
    // A bet voided by hand can still carry a final CLV from its legs' prices.
    const withVoid = [...bets, bet({ id: 5, status: "void", stake: 5, payout: 5, settledAt: "2026-01-05T00:00:00Z", clv: 0.4, clvFinal: true })];
    const s = summarize(withVoid);
    expect(s.avgClv).toBeCloseTo(0.025, 10);
    expect(s.clvBets).toBe(2);
  });

  it("has null rates on an empty ledger", () => {
    expect(summarize([])).toMatchObject({ bets: 0, profit: 0, roi: null, winRate: null, avgClv: null });
  });

  it("orders settled bets by settlement time with a running total", () => {
    expect(bankrollCurve(bets)).toEqual([
      { betId: 2, settledAt: "2026-01-02T00:00:00Z", status: "lost", profit: -20, cumulative: -20 },
      { betId: 1, settledAt: "2026-01-03T00:00:00Z", status: "won", profit: 15, cumulative: -5 },
      { betId: 3, settledAt: "2026-01-04T00:00:00Z", status: "void", profit: 0, cumulative: -5 },
    ]);
  });
});

describe("helpers", () => {
  it("converts SQLite timestamps to ISO", () => {
    expect(sqliteToIso("2026-12-02 10:11:12")).toBe("2026-12-02T10:11:12Z");
    expect(sqliteToIso("garbage")).toBe("garbage");
  });

  it("derives the market from the selection", () => {
    expect(marketFor("ml:4", "rounds")).toBe("moneyline");
    expect(marketFor("bet:over 1.5 rounds", "rounds")).toBe("rounds");
    expect(marketFor("bet:x", undefined)).toBe("other");
    expect(marketFor("bet:x", "nonsense")).toBe("other");
  });
});
