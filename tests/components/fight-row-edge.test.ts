import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import FightRow, { edgeChipTone, formatEdgeChip } from "@/components/FightRow";

type RowProps = Parameters<typeof FightRow>[0];

const base: RowProps = {
  id: 1,
  eventId: 1,
  fighterAName: "Isidor Halvorsen",
  fighterARecord: "20-2-0",
  fighterAProbability: 0.8,
  fighterBName: "Quentin Northcott",
  fighterBRecord: "15-5-0",
  fighterBProbability: 0.2,
  weightClass: "Lightweight",
};

function html(props: Partial<RowProps>) {
  return renderToStaticMarkup(createElement(FightRow, { ...base, ...props }));
}

describe("formatEdgeChip", () => {
  it("rounds to whole points (QA bug 6: 13.99 is +14, not +13)", () => {
    expect(formatEdgeChip(0.1399)).toBe("+14");
    expect(formatEdgeChip(0.064)).toBe("+6");
    expect(formatEdgeChip(0.02)).toBe("+2");
    expect(formatEdgeChip(0.0199)).toBe("+2");
    expect(formatEdgeChip(0.0149)).toBe("+1");
    expect(formatEdgeChip(0.004)).toBe("+0.4");
    expect(formatEdgeChip(-0.031)).toBe("-3");
    expect(formatEdgeChip(0)).toBe("0");
  });

  it("is teal from a shown +2, red from a shown -2, gray between", () => {
    expect(edgeChipTone(0.02)).toContain("text-ufc-teal");
    expect(edgeChipTone(0.0199)).toContain("text-ufc-teal");
    expect(edgeChipTone(0.0149)).toContain("text-ufc-gray-1");
    expect(edgeChipTone(-0.0149)).toContain("text-ufc-gray-1");
    expect(edgeChipTone(-0.02)).toContain("text-ufc-red");
  });

  it("shows the same number as the value panel and TOP VALUE", async () => {
    const { formatEdge } = await import("@/components/ValuePanel");
    for (const e of [0.1399, 0.0199, 0.0151, 0.064, 0.004, -0.031]) {
      expect(formatEdge(e)).toBe(`${formatEdgeChip(e)} PTS`);
    }
  });
});

describe("FightRow EDGE chip", () => {
  for (const variant of ["full", "compact"] as const) {
    it(`renders the ${variant} row unchanged without an edge`, () => {
      expect(html({ variant, edge: null, edgeSide: null })).toBe(html({ variant }));
      expect(html({ variant })).not.toContain("EDGE");
    });

    it(`shows EDGE +6 on the ${variant} row`, () => {
      const out = html({ variant, edge: 0.064, edgeSide: "b" });
      expect(out).toContain('data-testid="edge-chip"');
      expect(out.replace(/<!-- -->/g, "")).toContain(">EDGE +6<");
      expect(out).toContain("text-ufc-teal");
      expect(out).toContain("model edge on Quentin Northcott");
    });

    it(`shows no chip on a ${variant} row with a result`, () => {
      const out = html({ variant, edge: 0.064, edgeSide: "a", winnerSide: "a", resultLabel: "KO/TKO · R1 2:00" });
      expect(out).not.toContain("edge-chip");
    });
  }

  it("shows no chip for an edge that is not positive", () => {
    expect(html({ edge: 0, edgeSide: "a" })).not.toContain("edge-chip");
    expect(html({ edge: -0.05, edgeSide: "b", variant: "compact" })).not.toContain("edge-chip");
  });

  it("puts the chip on side A's label line in the full row", () => {
    const out = html({ variant: "full", edge: 0.03, edgeSide: "a" });
    expect(out.indexOf("edge-chip")).toBeLessThan(out.indexOf("ISIDOR HALVORSEN"));
  });
});
