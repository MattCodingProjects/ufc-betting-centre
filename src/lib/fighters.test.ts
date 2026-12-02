import { describe, expect, it } from "vitest";
import {
  ageFromDob,
  compareWeightClasses,
  foldText,
  formatMethod,
  matchesQuery,
  parseLengthInches,
  weightClassFromBout,
  winPct,
} from "./fighters";

describe("foldText / matchesQuery", () => {
  it("folds accents, NFKD leftovers and punctuation", () => {
    expect(foldText("Jan Błachowicz")).toBe("jan blachowicz");
    expect(foldText("José Aldo")).toBe("jose aldo");
    expect(foldText("Sean O'Malley")).toBe("sean o malley");
    expect(foldText("Ørjan Ðuric-Æsir")).toBe("orjan duric aesir");
  });

  it("matches words in any order, across name and nickname", () => {
    expect(matchesQuery("blachowicz", ["Jan Błachowicz"])).toBe(true);
    expect(matchesQuery("BŁACH jan", ["Jan Błachowicz"])).toBe(true);
    expect(matchesQuery("omalley", ["Sean O'Malley"])).toBe(true);
    expect(matchesQuery("suga", ["Sean O'Malley", "Suga"])).toBe(true);
    expect(matchesQuery("abernathy cole", ["Nikolai Abernathy-Cole"])).toBe(true);
    expect(matchesQuery("smith", ["Jan Błachowicz", null])).toBe(false);
    expect(matchesQuery("  ", ["anyone"])).toBe(true);
  });
});

describe("weight classes", () => {
  it("strips bout suffixes", () => {
    expect(weightClassFromBout("Lightweight Title Bout")).toBe("Lightweight");
    expect(weightClassFromBout("Women's Strawweight Bout")).toBe("Women's Strawweight");
    expect(weightClassFromBout("Catch Weight")).toBe("Catch Weight");
    expect(weightClassFromBout("")).toBeNull();
    expect(weightClassFromBout(null)).toBeNull();
  });

  it("orders lightest first, women after men, unknown last", () => {
    const sorted = ["Heavyweight", "Catch Weight", "Women's Flyweight", "Flyweight", "Lightweight"].sort(
      compareWeightClasses
    );
    expect(sorted).toEqual(["Flyweight", "Lightweight", "Heavyweight", "Women's Flyweight", "Catch Weight"]);
  });
});

describe("parseLengthInches", () => {
  it.each([
    [`6'2"`, 74],
    [`6' 2"`, 74],
    [`6'0"`, 72],
    [`5'11"`, 71],
    [`6'`, 72],
    [`6 ft 2 in`, 74],
    [`6'2''`, 74],
    [`74"`, 74],
    [`70.5"`, 70.5],
    [`74 in`, 74],
    [`74`, 74],
    [`6`, 72],
    [`188 cm`, 74],
    [74, 74],
  ])("%s is %s inches", (input, inches) => {
    expect(parseLengthInches(input)).toBe(inches);
  });

  it("separates heights the old first-number parse tied", () => {
    expect(parseLengthInches(`6'2"`)!).toBeGreaterThan(parseLengthInches(`6'0"`)!);
  });

  it.each([null, undefined, "", "--", "tall", `6'14"`, 0])("rejects %s", (input) => {
    expect(parseLengthInches(input as string | null)).toBeNull();
  });
});

describe("ageFromDob / winPct / formatMethod", () => {
  it("counts whole years in local time", () => {
    const now = new Date(2026, 11, 2);
    expect(ageFromDob("1994-12-02", now)).toBe(32);
    expect(ageFromDob("1994-12-03", now)).toBe(31);
    expect(ageFromDob("", now)).toBeNull();
    expect(ageFromDob("2030-01-01", now)).toBeNull();
  });

  it("computes win percentage over all bouts", () => {
    expect(winPct(11, 0, 1)).toBe(91.7);
    expect(winPct(0, 0, 0)).toBeNull();
  });

  it("abbreviates methods", () => {
    expect(formatMethod("KO/TKO")).toBe("KO/TKO");
    expect(formatMethod("Submission")).toBe("SUB");
    expect(formatMethod("Decision")).toBe("DEC");
    expect(formatMethod("No Contest")).toBe("NC");
    expect(formatMethod(null)).toBeNull();
  });
});
