import { describe, expect, it } from "vitest";
import { slipAnnouncement, slipStatusPhrase, slipSummary } from "./slipAnnouncement";

describe("slipSummary", () => {
  it("says the slip is empty", () => {
    expect(slipSummary(0, null, "american")).toBe("No legs on the slip.");
  });

  it("gives leg count, combined price and implied probability", () => {
    expect(slipSummary(3, 83.27, "american")).toBe("3 legs, combined odds +8227, implied 1.2%.");
    expect(slipSummary(1, 2.5, "decimal")).toBe("1 leg, combined odds 2.50, implied 40%.");
  });

  it("keeps two decimals below 1%", () => {
    expect(slipSummary(6, 400, "decimal")).toBe("6 legs, combined odds 400.00, implied 0.25%.");
  });

  it("asks for prices when the slip has no combined price", () => {
    expect(slipSummary(2, null, "american")).toBe("2 legs, no combined price: add a price to every leg.");
  });

  it("flags correlated legs", () => {
    expect(slipSummary(2, 4, "american", true)).toBe(
      "2 legs, combined odds +300, implied 25%. Same-fight legs are correlated, so Kelly is off."
    );
  });
});

describe("slipStatusPhrase", () => {
  it("names settled and live parlays", () => {
    expect(slipStatusPhrase({ status: "WON", wonLegs: 2, activeLegs: 2 })).toBe("Parlay hit.");
    expect(slipStatusPhrase({ status: "LOST", wonLegs: 0, activeLegs: 2 })).toBe("Parlay busted.");
    expect(slipStatusPhrase({ status: "VOID", wonLegs: 0, activeLegs: 0 })).toBe("All legs void, stake returned.");
    expect(slipStatusPhrase({ status: "LIVE", wonLegs: 1, activeLegs: 3 })).toBe("Live: 1 of 3 legs hit.");
  });

  it("is silent while nothing is settled", () => {
    expect(slipStatusPhrase({ status: "PENDING", wonLegs: 0, activeLegs: 2 })).toBeNull();
    expect(slipStatusPhrase({ status: "EMPTY", wonLegs: 0, activeLegs: 0 })).toBeNull();
  });
});

describe("slipAnnouncement", () => {
  it("joins the parts it has", () => {
    expect(slipAnnouncement(["Leg added.", null, "1 leg, combined odds +150, implied 40%."])).toBe(
      "Leg added. 1 leg, combined odds +150, implied 40%."
    );
    expect(slipAnnouncement([null, "Parlay hit.", "2 legs, combined odds +300, implied 25%."])).toBe(
      "Parlay hit. 2 legs, combined odds +300, implied 25%."
    );
  });
});
