import { describe, expect, it } from "vitest";
import { legChipStatus, legClvVoid } from "./ledgerView";

describe("legChipStatus", () => {
  it("shows an open or GRADE IT leg of a bet settled by hand as SETTLED BY HAND", () => {
    for (const bet of ["won", "lost", "void"] as const) {
      expect(legChipStatus({ status: "open" }, { status: bet })).toBe("hand");
      expect(legChipStatus({ status: "manual" }, { status: bet })).toBe("hand");
    }
  });

  it("keeps graded legs, and every leg of an open bet, as stored", () => {
    expect(legChipStatus({ status: "won" }, { status: "lost" })).toBe("won");
    expect(legChipStatus({ status: "lost" }, { status: "lost" })).toBe("lost");
    expect(legChipStatus({ status: "void" }, { status: "won" })).toBe("void");
    expect(legChipStatus({ status: "open" }, { status: "open" })).toBe("open");
    expect(legChipStatus({ status: "manual" }, { status: "open" })).toBe("manual");
  });
});

describe("legClvVoid", () => {
  it("is true for a void leg or any leg of a void bet", () => {
    expect(legClvVoid({ status: "void" }, { status: "won" })).toBe(true);
    expect(legClvVoid({ status: "won" }, { status: "void" })).toBe(true);
    expect(legClvVoid({ status: "open" }, { status: "void" })).toBe(true);
    expect(legClvVoid({ status: "won" }, { status: "won" })).toBe(false);
    expect(legClvVoid({ status: "open" }, { status: "open" })).toBe(false);
  });
});
