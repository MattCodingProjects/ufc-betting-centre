import { describe, expect, it } from "vitest";
import { tapeAdvantages } from "@/components/TaleOfTheTape";

const base = {
  height: null,
  reach: null,
  stance: "Orthodox",
  sig_strikes_per_min: null,
  striking_accuracy: null,
  strikes_absorbed_per_min: null,
  takedown_avg: null,
  takedown_accuracy: null,
  takedown_defense: null,
  submission_avg: null,
};

describe("tapeAdvantages", () => {
  it("compares feet and inches as inches", () => {
    const adv = tapeAdvantages(
      { ...base, name: "A", height: `6'2"` },
      { ...base, name: "B", height: `6'0"` }
    );
    expect(adv).toEqual({ a: 1, b: 0, compared: 1 });
  });

  it("counts only rows with values on both sides, ties for neither", () => {
    const adv = tapeAdvantages(
      {
        ...base,
        name: "A",
        reach: `74"`,
        dob: "1990-01-01",
        record_wins: 10,
        record_losses: 2,
        record_draws: 0,
        strikes_absorbed_per_min: 3.1,
        takedown_avg: 1.5,
      },
      {
        ...base,
        name: "B",
        reach: "188 cm",
        dob: "1995-01-01",
        record_wins: 20,
        record_losses: 2,
        record_draws: 0,
        strikes_absorbed_per_min: 4.2,
      }
    );
    // reach tie (74 vs 74), AGE to B (younger), WIN % to B, absorbed to A.
    expect(adv).toEqual({ a: 1, b: 2, compared: 4 });
  });

  it("works with the original props (no dob or record)", () => {
    const adv = tapeAdvantages({ ...base, name: "A" }, { ...base, name: "B" });
    expect(adv).toEqual({ a: 0, b: 0, compared: 0 });
  });
});
