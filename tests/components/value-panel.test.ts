import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ValuePanel, { formatEdge } from "@/components/ValuePanel";
import RecommendedBet, { priceBet } from "@/components/RecommendedBet";
import { DEFAULT_BANKROLL } from "@/lib/useBankroll";
import type { OddsLine, OddsPoint, OddsResponse } from "@/lib/odds";

// Demo fight 1: Isidor Halvorsen (29) -588 vs Quentin Northcott (27) +419 at DemoBook, AI 80/20.
const H = 29;
const N = 27;
const AT = "2026-12-02T22:39:19Z";

function point(id: number, odds: number, over: Partial<OddsPoint> = {}): OddsPoint {
  return { id, odds, source: "demo", book: "DemoBook", label: "x", capturedAt: AT, ...over };
}

function line(label: string, fighterId: number | null, points: OddsPoint[], market: OddsLine["market"] = "moneyline"): OddsLine {
  return { market, label, fighterId, open: points[0] ?? null, current: points[points.length - 1] ?? null, history: points };
}

function odds(northcott: OddsPoint[] = [point(6, 5.19)]): OddsResponse {
  return {
    fightId: 1,
    moneyline: {
      [H]: line("Isidor Halvorsen", H, [point(5, 1.17)]),
      [N]: line("Quentin Northcott", N, northcott),
    },
    bets: {
      "bet:isidor halvorsen to win": line("Isidor Halvorsen to win", H, [point(7, 1.17)]),
      "bet:over 1.5 rounds": line("Over 1.5 rounds", null, [point(8, 1.47)], "rounds"),
    },
  };
}

const MANUAL_NORTHCOTT = point(99, 2.5, { source: "manual", book: null, capturedAt: "2026-12-03T00:40:00Z" });

function panel(o: OddsResponse) {
  return renderToStaticMarkup(
    createElement(ValuePanel, {
      fightId: 1,
      sides: [
        { id: H, name: "Isidor Halvorsen", modelProb: 0.8 },
        { id: N, name: "Quentin Northcott", modelProb: 0.2 },
      ],
      odds: o,
      status: "ready",
      onRetry: () => {},
      onChanged: () => {},
      now: Date.parse(AT),
      settled: false,
    })
  ).replace(/<!-- -->/g, "");
}

/** The EDGE value shown on each side card, in card order. */
function edges(html: string): string[] {
  return [...html.matchAll(/>EDGE<\/dt><dd[^>]*><span[^>]*>([^<]+)</g)].map((m) => m[1]);
}

const BETS = [
  { id: 1, bet_type: "moneyline", pick: "Isidor Halvorsen to win", reasoning: "r", confidence: 0.8 },
  { id: 2, bet_type: "rounds", pick: "Over 1.5 rounds", reasoning: "r", confidence: 0.6 },
];

describe("ValuePanel de-vig rule (QA bug 1)", () => {
  it("de-vigs two DemoBook prices from the same capture", () => {
    const html = panel(odds());
    expect(html).toContain("VIG REMOVED");
    expect(html).toContain("REMOVED PROPORTIONALLY");
    // Halvorsen 0.80 vs fair 0.816: -2 points.
    expect(edges(html)[0]).toBe("-2 PTS");
  });

  it("does not de-vig a typed +150 for Northcott against the book price, and Halvorsen shows no positive edge", () => {
    const html = panel(odds([point(6, 5.19), MANUAL_NORTHCOTT]));
    expect(html).not.toContain("REMOVED PROPORTIONALLY");
    expect(html).toContain("DIFFERENT SOURCES OR BOOKS");
    expect(html).not.toContain(">VIG REMOVED<");
    const [halvorsen] = edges(html);
    expect(halvorsen.startsWith("+")).toBe(false);
    // 0.80 - 1/1.17 = -5.5 points, NO BET.
    expect(halvorsen).toBe("-5 PTS");
    expect(html).not.toContain("68.1%");
  });

  it("explains a side whose model beats the fair price but not the vig", () => {
    // Same book, same time, both 1.91: fair 50%; model 51% is EV negative.
    const o: OddsResponse = {
      fightId: 1,
      moneyline: {
        [H]: line("Isidor Halvorsen", H, [point(1, 1.91)]),
        [N]: line("Quentin Northcott", N, [point(2, 1.91)]),
      },
      bets: {},
    };
    const html = renderToStaticMarkup(
      createElement(ValuePanel, {
        fightId: 1,
        sides: [
          { id: H, name: "Isidor Halvorsen", modelProb: 0.51 },
          { id: N, name: "Quentin Northcott", modelProb: 0.49 },
        ],
        odds: o,
        status: "ready",
        onRetry: () => {},
        onChanged: () => {},
        now: Date.parse(AT),
        settled: false,
      })
    ).replace(/<!-- -->/g, "");
    expect(edges(html).every((e) => !e.startsWith("+"))).toBe(true);
    expect(html).toContain("ISIDOR HALVORSEN: THE MODEL BEATS THE FAIR PRICE BUT NOT THE VIG");
  });

  it("offers ADD TO PARLAY on each side with a status region", () => {
    const html = panel(odds());
    expect(html.match(/ADD TO PARLAY/g)).toHaveLength(2);
    expect(html.match(/role="status"/g)!.length).toBeGreaterThanOrEqual(2);
  });
});

describe("RecommendedBet pricing (QA bug 5)", () => {
  it("prices 'X to win' like the value panel: X's moneyline, de-vigged against the other side", () => {
    const p = priceBet(BETS[0], odds(), DEFAULT_BANKROLL);
    expect(p.moneyline).toBe(true);
    expect(p.selection).toBe(`ml:${H}`);
    expect(p.a!.devigged).toBe(true);
    expect(p.a!.pMarket).toBeCloseTo((1 / 1.17) / (1 / 1.17 + 1 / 5.19), 12);
    // LOG BET gets the fair probability and the other side's price.
    expect(p.fair).toBeCloseTo(p.a!.pMarket, 12);
    expect(p.opposingOdds).toBe(5.19);
    const html = renderToStaticMarkup(
      createElement(RecommendedBet, { bets: BETS, fightId: 1, odds: odds(), onOddsChanged: () => {}, now: Date.parse(AT), settled: false })
    ).replace(/<!-- -->/g, "");
    // Same number as the value panel's Halvorsen card.
    expect(html).toContain(`>${formatEdge(0.8 - p.a!.pMarket)}<`);
    expect(edges(panel(odds()))[0]).toBe(formatEdge(0.8 - p.a!.pMarket));
    expect(html).toContain("EDGE VS IMPLIED");
    expect(html.match(/ADD TO PARLAY/g)).toHaveLength(2);
  });

  it("follows the same no-de-vig rule after a typed price on the other side", () => {
    const p = priceBet(BETS[0], odds([point(6, 5.19), MANUAL_NORTHCOTT]), DEFAULT_BANKROLL);
    expect(p.a!.devigged).toBe(false);
    expect(p.a!.pMarket).toBeCloseTo(1 / 1.17, 12);
    expect(p.a!.edge!).toBeLessThanOrEqual(0);
    // Nor does LOG BET get a fair probability or a price to de-vig against.
    expect(p.fair).toBeNull();
    expect(p.opposingOdds).toBeNull();
  });

  it("weighs other picks against their own implied price", () => {
    const p = priceBet(BETS[1], odds(), DEFAULT_BANKROLL);
    expect(p.moneyline).toBe(false);
    expect(p.selection).toBe("bet:over 1.5 rounds");
    expect(p.a!.devigged).toBe(false);
    expect(p.a!.pMarket).toBeCloseTo(1 / 1.47, 12);
  });

  it("falls back to the bet's own line when X's moneyline has no price", () => {
    const o = odds();
    o.moneyline[H] = line("Isidor Halvorsen", H, []);
    const p = priceBet(BETS[0], o, DEFAULT_BANKROLL);
    expect(p.line!.current!.id).toBe(7);
    expect(p.selection).toBe("bet:isidor halvorsen to win");
    expect(p.a!.devigged).toBe(false);
  });
});

describe("RecommendedBet 'X to win' uses the AI side probability (review it5)", () => {
  // Demo fight 3: Valen Calloway-Reyes (48) 1.77 vs Ignatius Thornbury (41) 2.09 at DemoBook.
  // Claude's bet confidence 0.60 differs from the AI's win probability 0.69.
  const V = 48;
  const T = 41;
  const fight3: OddsResponse = {
    fightId: 3,
    moneyline: {
      [T]: line("Ignatius Thornbury", T, [point(11, 2.09)]),
      [V]: line("Valen Calloway-Reyes", V, [point(12, 1.77)]),
    },
    bets: {},
  };
  const sides: [{ id: number; name: string; modelProb: number }, { id: number; name: string; modelProb: number }] = [
    { id: V, name: "Valen Calloway-Reyes", modelProb: 0.69 },
    { id: T, name: "Ignatius Thornbury", modelProb: 0.31 },
  ];
  const rec = { id: 6, bet_type: "moneyline", pick: "Valen Calloway-Reyes to win", reasoning: "r", confidence: 0.6 };

  function recCard(s: { id: number; modelProb: number | null }[]) {
    return renderToStaticMarkup(
      createElement(RecommendedBet, { bets: [rec], fightId: 3, sides: s, odds: fight3, onOddsChanged: () => {}, now: Date.parse(AT), settled: false })
    ).replace(/<!-- -->/g, "");
  }
  const recEdge = (html: string) => html.match(/>EDGE<\/dt><dd[^>]*>([^<]+)</)?.[1];
  const recStake = (html: string) => html.match(/>STAKE<\/dt><dd[^>]*><span[^>]*>([^<]+)</)?.[1];

  it("shows the same edge and stake as the value panel's card for X", () => {
    const panelHtml = renderToStaticMarkup(
      createElement(ValuePanel, {
        fightId: 3,
        sides,
        odds: fight3,
        status: "ready",
        onRetry: () => {},
        onChanged: () => {},
        now: Date.parse(AT),
        settled: false,
      })
    ).replace(/<!-- -->/g, "");
    const panelEdge = edges(panelHtml)[0];
    const panelStake = panelHtml.match(/data-testid="stake-48"><span[^>]*>([^<]+)</)?.[1];
    expect(panelEdge).toBe("+15 PTS");
    expect(panelStake).toBe("$50");

    const html = recCard(sides);
    expect(recEdge(html)).toBe(panelEdge);
    expect(recStake(html)).toBe(panelStake);
    expect(html).toContain("MODEL 69% · AI WIN PROBABILITY");
    expect(html).not.toContain("CLAUDE BET CONFIDENCE");

    const p = priceBet(rec, fight3, DEFAULT_BANKROLL, sides);
    expect(p).toMatchObject({ model: 0.69, modelSource: "ai", selection: `ml:${V}` });
  });

  it("falls back to Claude's bet confidence, labelled, only without an AI probability for X", () => {
    const html = recCard([{ id: V, modelProb: null }, { id: T, modelProb: null }]);
    expect(recEdge(html)).toBe(formatEdge(0.6 - (1 / 1.77) / (1 / 1.77 + 1 / 2.09)));
    expect(recEdge(html)).toBe("+6 PTS");
    expect(html).toContain("MODEL 60% · CLAUDE BET CONFIDENCE");
    expect(priceBet(rec, fight3, DEFAULT_BANKROLL)).toMatchObject({ model: 0.6, modelSource: "bet" });
  });
});
