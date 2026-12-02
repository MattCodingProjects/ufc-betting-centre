import { describe, expect, it } from "vitest";
import {
  combine,
  correlatedFights,
  elapsedSeconds,
  findConflicts,
  gradeLeg,
  inversePick,
  parsePick,
  parseStoredSlip,
  resolveFighter,
  selectionKey,
  type ConflictLeg,
  type FightResult,
  type FightSides,
  type LegGrade,
} from "./parlay";

const SIDES: FightSides = {
  fighterAId: 23,
  fighterAName: "Valen Ashcombe",
  fighterBId: 17,
  fighterBName: "Osric Bramblewood",
};

function result(over: Partial<FightResult>): FightResult {
  return {
    fightId: 31,
    ...SIDES,
    winnerId: 23,
    resultMethod: "KO/TKO",
    resultRound: 1,
    resultTime: "2:00",
    status: "final",
    ...over,
  };
}

describe("resolveFighter", () => {
  it("matches full names and surnames, folding case and accents", () => {
    expect(resolveFighter("Valen Ashcombe", SIDES)).toBe(23);
    expect(resolveFighter("ashcombe", SIDES)).toBe(23);
    expect(resolveFighter("BRAMBLEWOOD", SIDES)).toBe(17);
    expect(resolveFighter("Bramblewood", { ...SIDES, fighterBName: "Osric Brämblewood" })).toBe(17);
  });

  it("folds letters NFKD leaves alone (ł, ø, ß) like the fighter search", () => {
    const sides = { fighterAId: 1, fighterAName: "Jan Błachowicz", fighterBId: 2, fighterBName: "Magomed Ankalaev" };
    expect(resolveFighter("Blachowicz", sides)).toBe(1);
    expect(resolveFighter("Błachowicz", sides)).toBe(1);
    expect(resolveFighter("Jan Blachowicz", sides)).toBe(1);
    expect(parsePick({ label: "Blachowicz to win" }, sides)).toEqual({ kind: "moneyline", fighterId: 1 });
    expect(parsePick({ label: "Blachowicz by KO/TKO" }, sides)).toEqual({ kind: "method", fighterId: 1, method: "KO/TKO" });
    expect(resolveFighter("Sorensen", { ...sides, fighterBName: "Mads Sørensen" })).toBe(2);
    expect(resolveFighter("Strauss", { ...sides, fighterBName: "Karl Strauß" })).toBe(2);
  });

  it("refuses partial words, unknown names and shared surnames", () => {
    expect(resolveFighter("combe", SIDES)).toBeNull();
    expect(resolveFighter("Smith", SIDES)).toBeNull();
    const twins = { fighterAId: 1, fighterAName: "Jarek Calloway-Reyes", fighterBId: 2, fighterBName: "Anselm Calloway-Reyes" };
    expect(resolveFighter("Calloway-Reyes", twins)).toBeNull();
    expect(resolveFighter("Jarek Calloway-Reyes", twins)).toBe(1);
  });
});

describe("parsePick", () => {
  // Every pick shape the options API produces from the demo data (moneyline
  // market ids, Claude's moneyline/method/rounds/parlay picks and the
  // inverse labels) plus a few common variants.
  const cases: [string, string | null, unknown][] = [
    ["ml id", "ml-23", { kind: "moneyline", fighterId: 23 }],
    ["ml id of another fight", "ml-99", null],
    ["Valen Ashcombe to win", null, { kind: "moneyline", fighterId: 23 }],
    ["Bramblewood ML", null, { kind: "moneyline", fighterId: 17 }],
    ["Ashcombe by KO/TKO", null, { kind: "method", fighterId: 23, method: "KO/TKO" }],
    ["Ashcombe by Submission", null, { kind: "method", fighterId: 23, method: "Submission" }],
    ["Bramblewood by Decision", null, { kind: "method", fighterId: 17, method: "Decision" }],
    ["Osric Bramblewood wins by unanimous decision", null, { kind: "method", fighterId: 17, method: "Decision" }],
    ["Over 1.5 rounds", null, { kind: "rounds", side: "over", line: 1.5 }],
    ["Under 2.5 rounds", null, { kind: "rounds", side: "under", line: 2.5 }],
    ["Over 4.5", null, { kind: "rounds", side: "over", line: 4.5 }],
    ["Fight goes the distance", null, { kind: "distance", goes: true }],
    ["Fight does not go the distance", null, { kind: "distance", goes: false }],
    ["Fight does NOT go the distance", null, { kind: "distance", goes: false }],
    ["Fight doesn’t go the distance.", null, { kind: "distance", goes: false }],
    [
      "Ashcombe ML + Over 1.5 rounds",
      null,
      { kind: "all", parts: [{ kind: "moneyline", fighterId: 23 }, { kind: "rounds", side: "over", line: 1.5 }] },
    ],
    ["Ashcombe by Spinning Wizardry", null, null],
    ["Over 2 rounds", null, null],
    ["Smith to win", null, null],
    ["Yes", null, null],
    ["Ashcombe ML + something odd", null, null],
  ];
  it.each(cases)("%s", (label, marketId, expected) => {
    expect(parsePick({ label, marketId }, SIDES)).toEqual(expected);
  });
});

describe("elapsedSeconds", () => {
  it.each([
    [1, "0:00", 0],
    [1, "2:30", 150],
    [3, "2:30", 750],
    [3, "2:29", 749],
    [3, "5:00", 900],
    [5, "5:00", 1500],
    [0, "1:00", null],
    [6, "1:00", null],
    [2, "5:01", null],
    [2, "61", null],
    [null, "1:00", null],
    [2, null, null],
  ] as const)("round %s at %s is %s", (round, time, expected) => {
    expect(elapsedSeconds(round, time)).toBe(expected);
  });
});

describe("gradeLeg", () => {
  // [description, pick label (or ml id), result overrides, expected grade]
  const table: [string, string, Partial<FightResult>, LegGrade][] = [
    ["pending result", "ml-23", { status: "pending", winnerId: null, resultMethod: null }, "PENDING"],
    ["moneyline winner", "ml-23", {}, "WON"],
    ["moneyline loser", "ml-17", {}, "LOST"],
    ["moneyline by name", "Valen Ashcombe to win", {}, "WON"],
    ["moneyline on a draw voids", "ml-23", { winnerId: null, resultMethod: "Draw", resultRound: 3, resultTime: "5:00" }, "VOID"],
    ["moneyline on a no contest voids", "ml-23", { winnerId: null, resultMethod: "No Contest" }, "VOID"],
    ["method hit", "Ashcombe by KO/TKO", {}, "WON"],
    ["method right fighter wrong method", "Ashcombe by Submission", {}, "LOST"],
    ["method wrong fighter", "Bramblewood by KO/TKO", {}, "LOST"],
    ["method decision variant", "Ashcombe by Decision", { resultMethod: "Decision", resultRound: 3, resultTime: "5:00" }, "WON"],
    ["method on a DQ win", "Ashcombe by KO/TKO", { resultMethod: "DQ" }, "LOST"],
    ["method on a draw loses", "Ashcombe by Decision", { winnerId: null, resultMethod: "Draw", resultRound: 3, resultTime: "5:00" }, "LOST"],
    ["method on a no contest voids", "Ashcombe by KO/TKO", { winnerId: null, resultMethod: "No Contest" }, "VOID"],
    ["over 2.5 exactly at 750 s wins", "Over 2.5 rounds", { resultRound: 3, resultTime: "2:30" }, "WON"],
    ["under 2.5 exactly at 750 s loses", "Under 2.5 rounds", { resultRound: 3, resultTime: "2:30" }, "LOST"],
    ["over 2.5 at 749 s loses", "Over 2.5 rounds", { resultRound: 3, resultTime: "2:29" }, "LOST"],
    ["under 2.5 at 749 s wins", "Under 2.5 rounds", { resultRound: 3, resultTime: "2:29" }, "WON"],
    ["over 1.5 at 451 s wins", "Over 1.5 rounds", { resultRound: 2, resultTime: "2:31" }, "WON"],
    ["under 1.5 in round 1", "Under 1.5 rounds", { resultRound: 1, resultTime: "4:59" }, "WON"],
    ["over 2.5 on a three round decision", "Over 2.5 rounds", { resultMethod: "Decision", resultRound: 3, resultTime: "5:00" }, "WON"],
    ["over 3.5 on a three round decision", "Over 3.5 rounds", { resultMethod: "Decision", resultRound: 3, resultTime: "5:00" }, "LOST"],
    ["rounds on a draw use the clock", "Over 2.5 rounds", { winnerId: null, resultMethod: "Draw", resultRound: 3, resultTime: "5:00" }, "WON"],
    ["rounds on a no contest voids", "Over 2.5 rounds", { winnerId: null, resultMethod: "No Contest", resultRound: 3, resultTime: "4:00" }, "VOID"],
    ["rounds without a clock is manual", "Over 2.5 rounds", { resultRound: null, resultTime: null }, "MANUAL"],
    ["goes the distance on a decision", "Fight goes the distance", { resultMethod: "Decision", resultRound: 3, resultTime: "5:00" }, "WON"],
    ["goes the distance on a finish", "Fight goes the distance", {}, "LOST"],
    ["does not go the distance on a finish", "Fight does not go the distance", { resultRound: 3, resultTime: "4:59" }, "WON"],
    ["does not go the distance on a decision", "Fight does NOT go the distance", { resultMethod: "Decision", resultRound: 3, resultTime: "5:00" }, "LOST"],
    ["goes the distance on a draw", "Fight goes the distance", { winnerId: null, resultMethod: "Draw", resultRound: 3, resultTime: "5:00" }, "WON"],
    ["technical decision does not go the distance", "Fight goes the distance", { resultMethod: "Decision", resultRound: 2, resultTime: "3:10", scheduledRounds: 3 }, "LOST"],
    ["technical decision wins does not go the distance", "Fight does not go the distance", { resultMethod: "Decision", resultRound: 2, resultTime: "3:10", scheduledRounds: 3 }, "WON"],
    ["technical decision method string", "Fight goes the distance", { resultMethod: "Technical Decision", resultRound: 3, resultTime: "1:00", scheduledRounds: 3 }, "LOST"],
    ["main event (five rounds inferred) decided at R3 5:00 goes the distance", "Fight goes the distance", { resultMethod: "Decision", resultRound: 3, resultTime: "5:00", scheduledRounds: 5 }, "WON"],
    ["main event (five rounds inferred) decided at R3 5:00: not going the distance loses", "Fight does not go the distance", { resultMethod: "Decision", resultRound: 3, resultTime: "5:00", scheduledRounds: 5 }, "LOST"],
    ["title bout decided at R3 5:00 is manual", "Fight goes the distance", { resultMethod: "Decision", resultRound: 3, resultTime: "5:00", scheduledRounds: 5, titleBout: true }, "MANUAL"],
    ["title bout decided at R3 5:00 is manual both ways", "Fight does not go the distance", { resultMethod: "Decision", resultRound: 3, resultTime: "5:00", scheduledRounds: 5, titleBout: true }, "MANUAL"],
    ["title bout decided at R5 5:00 goes the distance", "Fight goes the distance", { resultMethod: "Decision", resultRound: 5, resultTime: "5:00", scheduledRounds: 5, titleBout: true }, "WON"],
    ["technical detail at R3 5:00 does not go the distance", "Fight goes the distance", { resultMethod: "Decision", resultDetail: "Technical Unanimous", resultRound: 3, resultTime: "5:00", scheduledRounds: 5 }, "LOST"],
    ["technical detail at R3 5:00 wins not going the distance", "Fight does not go the distance", { resultMethod: "Decision", resultDetail: "Technical Unanimous", resultRound: 3, resultTime: "5:00", scheduledRounds: 3 }, "WON"],
    ["technical draw in the detail does not go the distance", "Fight goes the distance", { winnerId: null, resultMethod: "Draw", resultDetail: "Technical Draw", resultRound: 3, resultTime: "5:00" }, "LOST"],
    ["decision at R4 5:00 does not go the distance", "Fight goes the distance", { resultMethod: "Decision", resultRound: 4, resultTime: "5:00", scheduledRounds: 5 }, "LOST"],
    ["R5 decision goes the distance whatever the inferred schedule", "Fight goes the distance", { resultMethod: "Decision", resultRound: 5, resultTime: "5:00", scheduledRounds: 3 }, "WON"],
    ["five round decision goes the distance", "Fight goes the distance", { resultMethod: "Decision", resultRound: 5, resultTime: "5:00", scheduledRounds: 5 }, "WON"],
    ["three round decision goes the distance", "Fight goes the distance", { resultMethod: "Decision", resultRound: 3, resultTime: "5:00", scheduledRounds: 3 }, "WON"],
    ["unknown schedule: R5 decision goes the distance", "Fight goes the distance", { resultMethod: "Decision", resultRound: 5, resultTime: "5:00" }, "WON"],
    ["unknown schedule: R2 decision does not", "Fight goes the distance", { resultMethod: "Decision", resultRound: 2, resultTime: "5:00" }, "LOST"],
    ["technical draw does not go the distance", "Fight goes the distance", { winnerId: null, resultMethod: "Technical Draw", resultRound: 1, resultTime: "2:00", scheduledRounds: 3 }, "LOST"],
    ["decision without a clock is manual", "Fight goes the distance", { resultMethod: "Decision", resultRound: null, resultTime: null }, "MANUAL"],
    ["under 2.5 and goes the distance never both win", "Under 2.5 rounds", { resultMethod: "Decision", resultRound: 2, resultTime: "3:10", scheduledRounds: 3 }, "WON"],
    ["combined pick both parts hit", "Ashcombe ML + Over 1.5 rounds", { resultRound: 2, resultTime: "3:00" }, "WON"],
    ["combined pick one part misses", "Ashcombe ML + Over 1.5 rounds", { resultRound: 1, resultTime: "3:00" }, "LOST"],
    ["combined pick with a void part that would win is manual", "Ashcombe ML + Over 1.5 rounds", { winnerId: null, resultMethod: "Draw", resultRound: 3, resultTime: "5:00" }, "MANUAL"],
    ["combined pick with a void part and a lost part is manual", "Ashcombe ML + Under 1.5 rounds", { winnerId: null, resultMethod: "Draw", resultRound: 3, resultTime: "5:00" }, "MANUAL"],
    ["combined pick on a no contest voids", "Ashcombe ML + Over 1.5 rounds", { winnerId: null, resultMethod: "No Contest", resultRound: 3, resultTime: "5:00" }, "VOID"],
    ["unparseable pick is manual", "Ashcombe lands a spinning back fist", {}, "MANUAL"],
    ["unparseable pick on a no contest voids", "Ashcombe lands a spinning back fist", { winnerId: null, resultMethod: "No Contest" }, "VOID"],
  ];

  it.each(table)("%s", (_desc, pick, over, expected) => {
    const ref = pick.startsWith("ml-") ? { marketId: pick, label: "" } : { marketId: "rec-1", label: pick };
    expect(gradeLeg(ref, result(over))).toBe(expected);
  });

  it("uses the manual mark only for MANUAL legs", () => {
    const odd = { marketId: "rec-1", label: "Ashcombe lands a spinning back fist" };
    expect(gradeLeg(odd, result({}), "won")).toBe("WON");
    expect(gradeLeg(odd, result({}), "lost")).toBe("LOST");
    expect(gradeLeg({ marketId: "ml-17", label: "" }, result({}), "won")).toBe("LOST");
    expect(gradeLeg(odd, result({ status: "pending" }), "won")).toBe("PENDING");
  });
});

describe("findConflicts", () => {
  const leg = (legId: string, marketId: string, label: string, fightId = 31): ConflictLeg => ({
    legId,
    fightId,
    marketId,
    label,
  });

  it("blocks both moneyline sides of one fight", () => {
    const slip = [leg("a", "ml-23", "Valen Ashcombe to win")];
    expect(findConflicts(slip, leg("b", "ml-17", "Osric Bramblewood to win"))).toEqual({
      kind: "contradiction",
      with: "a",
    });
    expect(findConflicts(slip, leg("b", "ml-17", "Osric Bramblewood to win", 32))).toBeNull();
  });

  it("blocks a pick and its inverse even without fighter names", () => {
    const slip = [leg("a", "rec-2", "Over 1.5 rounds")];
    expect(findConflicts(slip, leg("b", "rec-2-inv", "Under 1.5 rounds"))?.kind).toBe("contradiction");
    const slip2 = [leg("a", "rec-3", "Fight does not go the distance")];
    expect(findConflicts(slip2, leg("b", "rec-4", "Fight goes the distance"))?.kind).toBe("contradiction");
  });

  it("blocks the same selection twice", () => {
    const slip = [leg("a", "rec-2", "Over 1.5 rounds")];
    expect(findConflicts(slip, leg("b", "rec-9", "over 1.5 rounds."))).toEqual({ kind: "duplicate", with: "a" });
  });

  it("with fighter names, blocks any two picks that cannot both win", () => {
    const slip = [leg("a", "rec-1", "Ashcombe by KO/TKO")];
    expect(findConflicts(slip, leg("b", "ml-17", "Osric Bramblewood to win"), SIDES)?.kind).toBe("contradiction");
    expect(findConflicts(slip, leg("b", "rec-5", "Ashcombe by Submission"), SIDES)?.kind).toBe("contradiction");
    expect(findConflicts(slip, leg("b", "rec-6", "Fight goes the distance"), SIDES)?.kind).toBe("contradiction");
    const rounds = [leg("a", "rec-7", "Under 1.5 rounds")];
    expect(findConflicts(rounds, leg("b", "rec-8", "Over 2.5 rounds"), SIDES)?.kind).toBe("contradiction");
  });

  it("models the scheduled rounds: a three round bout cannot go past round 3", () => {
    const slip = [leg("a", "rec-1", "Over 3.5 rounds")];
    const distance = leg("b", "rec-2", "Fight goes the distance");
    expect(findConflicts(slip, distance, { ...SIDES, scheduledRounds: 3 })?.kind).toBe("contradiction");
    expect(findConflicts(slip, distance, { ...SIDES, scheduledRounds: 5 })).toBeNull();
    // Unknown schedule: a five round decision is possible, so allow it.
    expect(findConflicts(slip, distance, SIDES)).toBeNull();
    // A title bout: the decision is at 25:00, past Over 4.5 and never Under 4.5
    // (one at 5:00 of round 3 is MANUAL, so no leg wins on it).
    const title = { ...SIDES, scheduledRounds: 5, titleBout: true };
    expect(findConflicts([leg("a", "rec-1", "Under 4.5 rounds")], distance, title)?.kind).toBe("contradiction");
    expect(findConflicts([leg("a", "rec-1", "Under 2.5 rounds")], distance, title)?.kind).toBe("contradiction");
    expect(findConflicts([leg("a", "rec-1", "Under 4.5 rounds")], distance, { ...SIDES, scheduledRounds: 3 })).toBeNull();
  });

  it("allows combos a main event can win together: its R3 decision goes the distance", () => {
    // Five rounds inferred from the bout order only (a promoted co-main is three).
    const main = { ...SIDES, scheduledRounds: 5 };
    const distance = leg("b", "rec-2", "Fight goes the distance");
    const under = [leg("a", "rec-1", "Under 4.5 rounds")];
    expect(findConflicts(under, distance, main)).toBeNull();
    expect(findConflicts([leg("a", "rec-1", "Over 3.5 rounds")], distance, main)).toBeNull();
    expect(findConflicts([leg("a", "rec-1", "Under 2.5 rounds")], distance, main)?.kind).toBe("contradiction");
    // Both legs win together on a decision at 5:00 of round 3.
    const r3 = result({ resultMethod: "Decision", resultRound: 3, resultTime: "5:00", scheduledRounds: 5 });
    expect(gradeLeg(under[0], r3)).toBe("WON");
    expect(gradeLeg(distance, r3)).toBe("WON");
  });

  it("treats a moneyline by name and by market id as the same bet", () => {
    const slip = [leg("a", "ml-23", "Valen Ashcombe to win")];
    expect(findConflicts(slip, leg("b", "rec-1", "Valen Ashcombe to win"), SIDES)).toEqual({
      kind: "duplicate",
      with: "a",
    });
  });

  it("allows correlated but compatible same-fight legs", () => {
    const slip = [leg("a", "ml-23", "Valen Ashcombe to win")];
    expect(findConflicts(slip, leg("b", "rec-1", "Ashcombe by KO/TKO"), SIDES)).toBeNull();
    expect(findConflicts(slip, leg("b", "rec-2", "Over 1.5 rounds"), SIDES)).toBeNull();
    expect(correlatedFights([...slip, leg("b", "rec-2", "Over 1.5 rounds"), leg("c", "ml-5", "x", 40)])).toEqual(
      new Set([31])
    );
  });
});

describe("combine", () => {
  it("multiplies prices and probabilities of the active legs", () => {
    const c = combine([
      { odds: 2, modelProb: 0.6, grade: "PENDING" },
      { odds: 1.5, modelProb: 0.7, grade: "PENDING" },
    ]);
    expect(c.decimal).toBeCloseTo(3, 10);
    expect(c.probability).toBeCloseTo(0.42, 10);
    expect(c.modelLegs).toBe(2);
    expect(c.status).toBe("PENDING");
  });

  it("drops void legs from the price", () => {
    const c = combine([
      { odds: 2, modelProb: 0.6, grade: "WON" },
      { odds: 3, modelProb: 0.4, grade: "VOID" },
      { odds: 1.5, modelProb: 0.7, grade: "PENDING" },
    ]);
    expect(c.decimal).toBeCloseTo(3, 10);
    expect(c.activeLegs).toBe(2);
    expect(c.voidLegs).toBe(1);
    expect(c.status).toBe("LIVE");
  });

  it("falls back to the implied probability when a leg has no model probability", () => {
    const c = combine([
      { odds: 2, modelProb: null, grade: "PENDING" },
      { odds: 4, modelProb: 0.3, grade: "PENDING" },
    ]);
    expect(c.probability).toBeCloseTo(0.15, 10);
    expect(c.modelLegs).toBe(1);
  });

  it("has no price while any active leg is unpriced", () => {
    const c = combine([
      { odds: 2, modelProb: 0.5, grade: "PENDING" },
      { odds: null, modelProb: 0.5, grade: "PENDING" },
    ]);
    expect(c.decimal).toBeNull();
    expect(c.probability).toBeCloseTo(0.25, 10);
  });

  it("settles the slip", () => {
    expect(combine([]).status).toBe("EMPTY");
    expect(combine([{ odds: 2, modelProb: 0.5, grade: "LOST" }, { odds: 2, modelProb: 0.5, grade: "PENDING" }]).status).toBe("LOST");
    expect(combine([{ odds: 2, modelProb: 0.5, grade: "WON" }, { odds: 2, modelProb: 0.5, grade: "VOID" }]).status).toBe("WON");
    const allVoid = combine([{ odds: 2, modelProb: 0.5, grade: "VOID" }]);
    expect(allVoid.status).toBe("VOID");
    expect(allVoid.decimal).toBeNull();
    expect(combine([{ odds: 2, modelProb: 0.5, grade: "MANUAL" }]).status).toBe("PENDING");
  });
});

describe("inversePick and selectionKey", () => {
  it("inverts rounds and distance picks", () => {
    expect(inversePick("Over 1.5 rounds")).toBe("Under 1.5 rounds");
    expect(inversePick("Under 2.5 rounds")).toBe("Over 2.5 rounds");
    expect(inversePick("Fight goes the distance")).toBe("Fight does NOT go the distance");
    expect(inversePick("Fight does not go the distance")).toBe("Fight goes the distance");
    expect(inversePick("Ashcombe by KO/TKO")).toBeNull();
  });

  it("has no inverse for combined picks (swapping one part is not the complement)", () => {
    expect(inversePick("Greystone ML + Over 1.5 rounds")).toBeNull();
    expect(inversePick("Ashcombe ML + Under 1.5 rounds")).toBeNull();
    expect(inversePick("Ashcombe to win and over 2.5 rounds")).toBeNull();
  });

  it("builds the shared odds selection keys", () => {
    expect(selectionKey({ marketId: "ml-23", label: "Valen Ashcombe to win" })).toBe("ml:23");
    expect(selectionKey({ marketId: "rec-2-inv", label: "Fight does NOT go the distance" })).toBe(
      "bet:fight does not go the distance"
    );
  });
});

describe("parseStoredSlip", () => {
  const oldLeg = {
    legId: "31-ml-23",
    fightId: 31,
    matchup: "Valen Ashcombe vs Osric Bramblewood",
    eventName: "Demo Fight Night 5",
    marketId: "ml-23",
    category: "MONEYLINE",
    label: "Valen Ashcombe to win",
    confidence: 0.6,
  };

  it("migrates the original format", () => {
    const legs = parseStoredSlip(JSON.stringify([oldLeg]));
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({ ...oldLeg, selection: "ml:23" });
    expect(legs[0].odds).toBeUndefined();
    expect(legs[0].manual).toBeUndefined();
  });

  it("keeps odds and manual marks, and drops invalid entries", () => {
    const legs = parseStoredSlip(
      JSON.stringify([
        { ...oldLeg, odds: 2.5, manual: "won" },
        { ...oldLeg },
        { ...oldLeg, legId: "x", fightId: -1 },
        { ...oldLeg, legId: "y", odds: 0.5, manual: "maybe", confidence: 7 },
        "junk",
        null,
      ])
    );
    expect(legs.map((l) => l.legId)).toEqual(["31-ml-23", "y"]);
    expect(legs[0].odds).toBe(2.5);
    expect(legs[0].manual).toBe("won");
    expect(legs[1].odds).toBeUndefined();
    expect(legs[1].manual).toBeUndefined();
    expect(legs[1].confidence).toBeNull();
  });

  it("survives junk", () => {
    expect(parseStoredSlip(null)).toEqual([]);
    expect(parseStoredSlip("{")).toEqual([]);
    expect(parseStoredSlip('{"a":1}')).toEqual([]);
    expect(parseStoredSlip(JSON.stringify({ legs: [oldLeg] }))).toHaveLength(1);
  });
});
