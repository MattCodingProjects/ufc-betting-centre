import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LiveStatus, { NO_ANNOUNCEMENT, announce } from "@/components/ui/LiveStatus";

const SRC = path.resolve(__dirname, "..", "..", "src");

describe("LiveStatus", () => {
  it("gives a repeated message a new sequence number, so it is announced again", () => {
    const first = announce(NO_ANNOUNCEMENT, "Leg marked won.");
    const second = announce(first, "Leg marked won.");
    expect(second.text).toBe(first.text);
    expect(second.seq).not.toBe(first.seq);
  });

  it("renders a polite status region with the text in its own node", () => {
    const out = renderToStaticMarkup(
      createElement(LiveStatus, { announcement: announce(NO_ANNOUNCEMENT, "Bet reopened."), testId: "x" })
    );
    expect(out).toBe(
      '<div role="status" aria-atomic="true" class="sr-only" data-testid="x"><span>Bet reopened.</span></div>'
    );
    expect(renderToStaticMarkup(createElement(LiveStatus, { announcement: NO_ANNOUNCEMENT }))).toBe(
      '<div role="status" aria-atomic="true" class="sr-only"></div>'
    );
  });

  it("is what the ledger announces its actions with", () => {
    const page = fs.readFileSync(path.join(SRC, "app", "ledger", "page.tsx"), "utf8");
    expect(page).toContain("<LiveStatus announcement={announcement}");
    expect(page).toContain("setAnnouncement((prev) => announce(prev, done))");
  });
});

describe("LogBetDialog RETURNS", () => {
  it("is not a live region (it would speak on every keystroke)", () => {
    const dialog = fs.readFileSync(path.join(SRC, "components", "LogBetDialog.tsx"), "utf8");
    const at = dialog.indexOf(">RETURNS<");
    expect(at).toBeGreaterThan(0);
    const block = dialog.slice(at, dialog.indexOf("</div>\n              </div>", at));
    expect(block).toContain("formatMoney");
    expect(block).not.toMatch(/aria-live/);
  });
});
