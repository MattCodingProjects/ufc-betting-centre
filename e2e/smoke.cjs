#!/usr/bin/env node
/*
 * Browser smoke test against a running app (does not start a server).
 *
 * Usage:
 *   node e2e/smoke.cjs [baseUrl] [screenshotDir]
 *   node e2e/smoke.cjs http://localhost:3000 /tmp/ufc-smoke
 *
 * Visits the main pages at 375, 768 and 1280 px wide in the
 * America/Los_Angeles timezone. A page fails on a navigation status >= 400,
 * console errors, uncaught page errors, same-origin responses >= 400 or
 * horizontal overflow. Full-page screenshots go to screenshotDir, which must
 * be outside the repository. Exits 1 if anything failed.
 *
 * Uses the globally installed `playwright` package (not @playwright/test).
 */
/* eslint-disable @typescript-eslint/no-require-imports -- plain CommonJS script run by node */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");

const REPO_ROOT = path.resolve(__dirname, "..");
const BASE_URL = (process.argv[2] || "http://localhost:3000").replace(/\/+$/, "");
const SHOT_DIR = path.resolve(process.argv[3] || path.join(os.tmpdir(), "ufc-smoke"));

const PAGES = [
  { name: "home", path: "/" },
  { name: "event-1", path: "/events/1" },
  { name: "fight-1-1", path: "/events/1/fights/1" },
  { name: "fighters", path: "/fighters" },
  { name: "fighter-17", path: "/fighters/17" },
  { name: "fighter-29", path: "/fighters/29" },
  { name: "critics", path: "/critics" },
  { name: "parlay", path: "/parlay" },
  { name: "events-archive", path: "/events" },
  { name: "event-4", path: "/events/4" },
  { name: "accuracy", path: "/accuracy" },
];
const WIDTHS = [375, 768, 1280];
const TIMEZONE = "America/Los_Angeles";
const NAV_TIMEOUT_MS = 90_000;
const SETTLE_MS = 500;

function insideRepo(dir) {
  const rel = path.relative(REPO_ROOT, dir);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Elements whose right edge passes the viewport, for overflow diagnostics. */
function findOverflow() {
  const doc = document.documentElement;
  const width = doc.clientWidth;
  const offenders = [];
  if (doc.scrollWidth > width + 1) {
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > width + 1) {
        const parent = el.parentElement;
        // Report the outermost offender of a chain only.
        if (parent && parent.getBoundingClientRect().right > width + 1) continue;
        const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 4).join(".") : "";
        offenders.push(`${el.tagName.toLowerCase()}${cls ? "." + cls : ""} right=${Math.round(r.right)}`);
        if (offenders.length >= 5) break;
      }
    }
  }
  return { scrollWidth: doc.scrollWidth, clientWidth: width, offenders };
}

async function checkPage(browser, page, width) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    timezoneId: TIMEZONE,
    locale: "en-US",
  });
  const tab = await context.newPage();
  const problems = [];
  const origin = new URL(BASE_URL).origin;

  tab.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console error: ${msg.text().slice(0, 300)}`);
  });
  tab.on("pageerror", (err) => problems.push(`page error: ${String(err.message || err).slice(0, 300)}`));
  tab.on("response", (res) => {
    const url = res.url();
    if (url.startsWith(origin) && res.status() >= 400) {
      problems.push(`HTTP ${res.status()} ${url.slice(origin.length)}`);
    }
  });

  try {
    const res = await tab.goto(BASE_URL + page.path, { waitUntil: "networkidle", timeout: NAV_TIMEOUT_MS });
    if (!res) problems.push("no navigation response");
    else if (res.status() >= 400) problems.push(`navigation status ${res.status()}`);
    await tab.waitForTimeout(SETTLE_MS);

    const overflow = await tab.evaluate(findOverflow);
    if (overflow.scrollWidth > overflow.clientWidth + 1) {
      problems.push(
        `horizontal overflow: scrollWidth ${overflow.scrollWidth} > ${overflow.clientWidth}` +
          (overflow.offenders.length ? ` (${overflow.offenders.join("; ")})` : "")
      );
    }

    const file = path.join(SHOT_DIR, `${page.name}-${width}.png`);
    await tab.screenshot({ path: file, fullPage: true });
  } catch (err) {
    problems.push(`exception: ${String(err && err.message ? err.message : err).split("\n")[0]}`);
  } finally {
    await context.close();
  }
  return problems;
}

async function main() {
  if (insideRepo(SHOT_DIR)) {
    console.error(`screenshot dir must be outside the repository: ${SHOT_DIR}`);
    process.exit(2);
  }
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  console.log(`smoke: ${BASE_URL} (timezone ${TIMEZONE}), screenshots in ${SHOT_DIR}`);
  const browser = await chromium.launch();
  let failures = 0;
  let checks = 0;
  try {
    for (const page of PAGES) {
      for (const width of WIDTHS) {
        checks += 1;
        const problems = await checkPage(browser, page, width);
        const label = `${page.path} @${width}`;
        if (problems.length === 0) {
          console.log(`PASS ${label}`);
        } else {
          failures += 1;
          console.log(`FAIL ${label}`);
          for (const p of [...new Set(problems)]) console.log(`     - ${p}`);
        }
      }
    }
  } finally {
    await browser.close();
  }

  console.log(`\n${checks - failures}/${checks} checks passed`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
