import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AIPrediction, { winProbabilityLabel } from "@/components/AIPrediction";
import CriticPicks, { criticOutcome } from "@/components/CriticPicks";
import FighterHead2Head from "@/components/FighterHead2Head";
import {
  FightResultBanner,
  fightOutcome,
  pickOutcome,
  resultLabel,
  type FightResultFields,
} from "@/components/FightResult";

const clean = (html: string) => html.replace(/<!-- -->/g, "");

const base = { fighter_a_id: 37, fighter_b_id: 33 };
const sub: FightResultFields = {
  ...base,
  winner_id: 33,
  result_method: "Submission",
  result_round: 2,
  result_time: "1:12",
  result_detail: "D'Arce choke",
};
const draw: FightResultFields = { ...base, winner_id: null, result_method: "Draw", result_round: 3, result_time: "5:00", result_detail: null };
const nc: FightResultFields = { ...base, winner_id: null, result_method: "No Contest", result_round: 1, result_time: "0:45", result_detail: "Accidental eye poke" };
const none: FightResultFields = { ...base, winner_id: null, result_method: null, result_round: null, result_time: null, result_detail: null };

describe("fight result helpers", () => {
  it("labels the result like the event page", () => {
    expect(resultLabel(sub)).toBe("SUBMISSION · R2 1:12 · D'ARCE CHOKE");
    expect(resultLabel({ ...sub, result_detail: "submission" })).toBe("SUBMISSION · R2 1:12");
    expect(resultLabel(draw)).toBe("DRAW · R3 5:00");
    expect(resultLabel({ ...base, winner_id: 37 })).toBe("FINAL");
    expect(resultLabel(none)).toBeNull();
  });

  it("finds the winner's side, or none for a draw or no contest", () => {
    expect(fightOutcome(sub)).toEqual({
      resolved: true,
      winnerSide: "b",
      winnerId: 33,
      label: "SUBMISSION · R2 1:12 · D'ARCE CHOKE",
    });
    expect(fightOutcome(draw)).toMatchObject({ resolved: true, winnerSide: null, winnerId: null });
    expect(fightOutcome(nc)).toMatchObject({ resolved: true, winnerSide: null });
    expect(fightOutcome(none)).toEqual({ resolved: false, winnerSide: null, winnerId: null, label: null });
  });

  it("grades a pick as hit, miss or no winner", () => {
    expect(pickOutcome(fightOutcome(sub), 33)).toBe("hit");
    expect(pickOutcome(fightOutcome(sub), 37)).toBe("miss");
    expect(pickOutcome(fightOutcome(draw), 37)).toBe("no-winner");
    expect(pickOutcome(fightOutcome(sub), null)).toBeNull();
    expect(pickOutcome(fightOutcome(none), 37)).toBeNull();
  });
});

describe("FightResultBanner", () => {
  const render = (f: FightResultFields, eventPast = true, ai: "hit" | "miss" | "no-winner" | null = null) =>
    clean(
      renderToStaticMarkup(
        createElement(FightResultBanner, {
          outcome: fightOutcome(f),
          fighterAName: "Lucan Rosenquist",
          fighterBName: "Gustav Sandoval-Pike",
          eventPast,
          aiOutcome: ai,
        })
      )
    );

  it("names the winner, method, round, time and detail", () => {
    const html = render(sub, true, "miss");
    expect(html).toContain(">RESULT<");
    expect(html).toContain("GUSTAV SANDOVAL-PIKE WINS");
    expect(html).toContain("(winner)");
    expect(html).toContain("SUBMISSION · R2 1:12 · D&#x27;ARCE CHOKE");
    expect(html).toContain("AI PICK");
    expect(html).toContain(">MISS<");
  });

  it("shows a draw and a no contest without a winner", () => {
    const d = render(draw, true, "no-winner");
    expect(d).toContain(">DRAW<");
    expect(d).toContain("R3 5:00");
    expect(d).not.toContain("(winner)");
    expect(d).toContain(">NO WINNER<");
    const n = render(nc);
    expect(n).toContain(">NO CONTEST<");
    expect(n).toContain("R1 0:45 · ACCIDENTAL EYE POKE");
  });

  it("reads NO RESULT YET after the event and renders nothing before it", () => {
    expect(render(none, true)).toContain("NO RESULT YET");
    expect(render(none, false)).toBe("");
  });
});

describe("AIPrediction", () => {
  const props = {
    reasoning: "Because.",
    confidence: 0.8,
    pickedFighterName: "Isidor Halvorsen",
    methodOfVictory: "KO/TKO",
  };

  it("labels the figure as the win probability and the method separately", () => {
    expect(winProbabilityLabel(0.8)).toBe("80% WIN PROBABILITY");
    const html = clean(renderToStaticMarkup(createElement(AIPrediction, props)));
    expect(html).toContain("80% WIN PROBABILITY");
    expect(html).toContain("METHOD: KO/TKO");
    expect(html).not.toContain("CONFIDENCE");
    expect(html).not.toContain("ai-pick-outcome");
  });

  it("marks the pick HIT or MISS once there is a result", () => {
    const hit = renderToStaticMarkup(createElement(AIPrediction, { ...props, outcome: "hit" }));
    expect(hit).toContain(">HIT<");
    const miss = renderToStaticMarkup(createElement(AIPrediction, { ...props, outcome: "miss" }));
    expect(miss).toContain(">MISS<");
    expect(miss).toContain("border-ufc-red");
  });
});

describe("CriticPicks", () => {
  const picks = [
    { source_name: "Ann", picked_fighter_id: 37, confidence: 0.6, reasoning: null },
    { source_name: "Bob", picked_fighter_id: 33, confidence: 0.6, reasoning: null },
  ];
  const props = { picks, fighterAId: 37, fighterAName: "Lucan Rosenquist", fighterBName: "Gustav Sandoval-Pike", aiPickedFighterId: 37 };

  it("grades a critic pick", () => {
    expect(criticOutcome(33, 33)).toBe("hit");
    expect(criticOutcome(37, 33)).toBe("miss");
    expect(criticOutcome(37, null)).toBe("no-winner");
    expect(criticOutcome(37, undefined)).toBeNull();
  });

  it("is unchanged without a result", () => {
    const html = renderToStaticMarkup(createElement(CriticPicks, props));
    expect(html).not.toContain("critic-outcome");
    expect(html).toBe(renderToStaticMarkup(createElement(CriticPicks, { ...props, winnerId: undefined })));
  });

  it("marks each row RIGHT or WRONG in words", () => {
    const html = renderToStaticMarkup(createElement(CriticPicks, { ...props, winnerId: 33 }));
    const rows = html.split("critic-outcome").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/>WRONG</);
    expect(rows[1]).toMatch(/>RIGHT</);
    const drawn = renderToStaticMarkup(createElement(CriticPicks, { ...props, winnerId: null }));
    expect(drawn.match(/>NO WINNER</g)).toHaveLength(2);
  });
});

describe("FighterHead2Head", () => {
  const f = (id: number, name: string) => ({
    id,
    name,
    record_wins: 1,
    record_losses: 0,
    record_draws: 0,
    photo_url: null,
  });
  const props = { fighterA: f(37, "Lucan Rosenquist"), fighterB: f(33, "Gustav Sandoval-Pike"), probabilityA: 0.8, probabilityB: 0.2 };

  it("highlights the AI favourite without a result", () => {
    const html = renderToStaticMarkup(createElement(FighterHead2Head, props));
    expect(html).not.toContain("h2h-win-chip");
    expect(html).toContain("text-ufc-teal");
  });

  it("puts the W chip on the winner and dims the loser instead", () => {
    const html = renderToStaticMarkup(createElement(FighterHead2Head, { ...props, winnerSide: "b" }));
    expect(html.match(/h2h-win-chip/g)).toHaveLength(1);
    // The chip sits in fighter B's name, after it.
    expect(html.indexOf("GUSTAV SANDOVAL-PIKE")).toBeLessThan(html.indexOf("h2h-win-chip"));
    expect(html).not.toContain("text-ufc-teal tracking");
    expect(html).not.toMatch(/tracking-tighter text-ufc-teal/);
    // Loser's name is dimmed.
    expect(html).toMatch(/text-ufc-gray-2"><!-- -->?LUCAN ROSENQUIST|text-ufc-gray-2">LUCAN ROSENQUIST/);
  });

  it("highlights nobody on a draw", () => {
    const html = renderToStaticMarkup(createElement(FighterHead2Head, { ...props, winnerSide: null }));
    expect(html).not.toContain("h2h-win-chip");
    expect(html).not.toMatch(/tracking-tighter text-ufc-teal/);
  });
});
