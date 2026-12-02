import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const FILE = path.resolve(__dirname, "..", "..", "src", "app", "events", "[eventId]", "page.tsx");

/** The comment lines directly above `function <name>(`. */
function commentAbove(source: string, name: string): string {
  const lines = source.split("\n");
  const at = lines.findIndex((l) => l.startsWith(`function ${name}(`));
  expect(at, `function ${name}`).toBeGreaterThan(0);
  const out: string[] = [];
  for (let i = at - 1; i >= 0; i--) {
    const l = lines[i].trim();
    if (!(l.startsWith("//") || l.startsWith("/**") || l.startsWith("*"))) break;
    out.unshift(l);
  }
  return out.join("\n");
}

describe("event page helper doc comments", () => {
  const source = fs.readFileSync(FILE, "utf8");

  it("documents resultPropsFor directly above it", () => {
    expect(commentAbove(source, "resultPropsFor")).toMatch(/^\/\*\* Result props for FightRow/);
  });

  it("keeps only the EDGE chip comment above edgePropsFor", () => {
    const doc = commentAbove(source, "edgePropsFor");
    expect(doc).toMatch(/EDGE chip/);
    expect(doc).not.toMatch(/Result props/);
  });
});
