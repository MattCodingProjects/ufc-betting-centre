import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LegGradeButtons from "@/components/LegGradeButtons";

function html(label = "Performance bonus", busy = false) {
  return renderToStaticMarkup(createElement(LegGradeButtons, { label, busy, onGrade: () => {} }));
}

describe("LegGradeButtons (ledger GRADE IT)", () => {
  it("offers WON, LOST and VOID, each naming the leg it marks", () => {
    const out = html();
    const buttons = [...out.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) =>
      m[1].replace(/<[^>]+>/g, "")
    );
    expect(buttons).toEqual([
      "WON for Performance bonus",
      "LOST for Performance bonus",
      "VOID for Performance bonus",
    ]);
    expect(out).toContain('role="group"');
    expect(out).toContain('aria-label="Grade Performance bonus"');
  });

  it("disables every button while busy", () => {
    expect(html("x", true).match(/<button[^>]*disabled=""/g)).toHaveLength(3);
  });
});
