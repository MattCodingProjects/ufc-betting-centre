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
 * be outside the repository. Then runs the behaviour checks in
 * BEHAVIOUR_CHECKS (with /api/refresh mocked, so no scraper runs). Exits 1 if
 * anything failed.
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
  { name: "fighters-search-hal", path: "/fighters?q=hal" },
  { name: "fighters-compare-17-23", path: "/fighters/compare?a=17&b=23" },
  { name: "fighter-17", path: "/fighters/17" },
  { name: "fighter-29", path: "/fighters/29" },
  { name: "critics", path: "/critics" },
  { name: "parlay", path: "/parlay" },
  { name: "events-archive", path: "/events" },
  { name: "event-4", path: "/events/4" },
  { name: "accuracy", path: "/accuracy" },
  { name: "ledger", path: "/ledger" },
  { name: "value", path: "/value" },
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

/**
 * Home page: the "back to idle" timer armed when a refresh fails must not
 * fire into a later run. A 409 arms a 5 s reset; a second run started 3 s
 * later must still show as running at 5.5 s.
 */
async function checkRefreshResetTimer(browser) {
  const context = await browser.newContext({ timezoneId: TIMEZONE, locale: "en-US" });
  const tab = await context.newPage();
  const problems = [];
  let calls = 0;
  let releaseSecond;
  const secondDone = new Promise((resolve) => (releaseSecond = resolve));
  try {
    await tab.route("**/api/refresh", async (route) => {
      calls += 1;
      if (calls === 1) {
        return route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ error: "Refresh already running" }),
        });
      }
      await secondDone;
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body:
          'data: {"type":"plan","steps":[{"key":"events","name":"Scraping events"}]}\n\n' +
          'data: {"type":"done","status":"complete","skipped":[],"results":[]}\n\n',
      });
    });
    await tab.goto(BASE_URL + "/", { waitUntil: "networkidle", timeout: NAV_TIMEOUT_MS });
    const button = tab.getByRole("button", { name: /REFRESH/ });
    await button.click();
    await tab.getByText("A refresh is already running").waitFor({ timeout: 5000 });
    await tab.waitForTimeout(3000);
    await button.click();
    await tab.waitForTimeout(2500); // the first run's reset would fire now
    if (!(await button.isDisabled())) problems.push("a stale reset timer ended the running refresh");
    const text = (await button.textContent()) || "";
    if (!text.includes("REFRESHING")) problems.push(`button reads "${text.trim()}" during a run`);
  } catch (err) {
    problems.push(`exception: ${String(err && err.message ? err.message : err).split("\n")[0]}`);
  } finally {
    releaseSecond();
    await context.close();
  }
  return problems;
}

/**
 * Home page: the Navbar and the FreshnessStrip share one /api/status poller,
 * so loading the page requests it once, and the strip still fills in.
 */
async function checkSingleStatusPoll(browser) {
  const context = await browser.newContext({ timezoneId: TIMEZONE, locale: "en-US" });
  const tab = await context.newPage();
  const problems = [];
  let requests = 0;
  tab.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/status") requests += 1;
  });
  try {
    await tab.goto(BASE_URL + "/", { waitUntil: "networkidle", timeout: NAV_TIMEOUT_MS });
    await tab.waitForTimeout(1000);
    if (requests !== 1) problems.push(`${requests} /api/status requests on one home page load (expected 1)`);
    const chips = await tab.locator("[data-freshness-strip] [data-freshness]").count();
    if (chips === 0) problems.push("freshness strip shows no scraper chips");
  } catch (err) {
    problems.push(`exception: ${String(err && err.message ? err.message : err).split("\n")[0]}`);
  } finally {
    await context.close();
  }
  return problems;
}

const SLIP_KEY = "ufc-bc-parlay";
// slipStore.SLIP_CHANGE_EVENT
const SLIP_CHANGE_EVENT = "ufc-bc-parlay-change";
/** Two moneyline legs on different fights (1 and 3), each at 2.00. */
const TWO_LEG_SLIP = [
  { legId: "1-ml-29", fightId: 1, matchup: "x", eventName: "e", marketId: "ml-29", category: "MONEYLINE", label: "Isidor Halvorsen to win", confidence: 0.5, selection: "ml:29", odds: 2.0 },
  { legId: "3-ml-48", fightId: 3, matchup: "y", eventName: "e", marketId: "ml-48", category: "MONEYLINE", label: "Valen Calloway-Reyes to win", confidence: 0.526, selection: "ml:48", odds: 2.0 },
];

/**
 * Parlay page: the slip's edge uses the app's one precision and colour
 * (whole points, teal only from +2). Two legs on different fights at 2.00
 * with 50% and 52.6% give a combined 26.3% at 5.00 implied 25%: +1.3 points,
 * shown as "+1 PTS" in gray. The slip is removed afterwards.
 */
async function checkParlayEdgeDisplay(browser) {
  const context = await browser.newContext({ timezoneId: TIMEZONE, locale: "en-US" });
  const tab = await context.newPage();
  const problems = [];
  const slip = TWO_LEG_SLIP;
  try {
    await tab.goto(BASE_URL + "/", { waitUntil: "networkidle", timeout: NAV_TIMEOUT_MS });
    await tab.evaluate(([key, value]) => localStorage.setItem(key, value), [SLIP_KEY, JSON.stringify(slip)]);
    await tab.goto(BASE_URL + "/parlay", { waitUntil: "networkidle", timeout: NAV_TIMEOUT_MS });
    const edge = tab.locator("[data-testid=edge]");
    await tab.waitForFunction(() => document.querySelector("[data-testid=edge]")?.textContent?.includes("PTS"), null, {
      timeout: 10_000,
    });
    const text = ((await edge.textContent()) || "").trim();
    const cls = (await edge.getAttribute("class")) || "";
    if (text !== "+1 PTS") problems.push(`edge reads "${text}" (expected "+1 PTS")`);
    if (!cls.includes("text-ufc-gray-1")) problems.push(`edge of +1 point has class "${cls}" (expected gray)`);
  } catch (err) {
    problems.push(`exception: ${String(err && err.message ? err.message : err).split("\n")[0]}`);
  } finally {
    await tab.evaluate((key) => localStorage.removeItem(key), SLIP_KEY).catch(() => {});
    await context.close();
  }
  return problems;
}

/**
 * Parlay page: an open slip reloads when legs are added elsewhere, so its
 * next save cannot overwrite them. Another tab (a second page of the same
 * context) clicks ADD TO PARLAY on fight 1: the open /parlay page gets the
 * `storage` event and shows the leg. Then a two-leg slip written in the
 * parlay page's own window (as slipStore.writeSlip does, which fires no
 * `storage` event there) with SLIP_CHANGE_EVENT: the page shows both legs.
 * The slip is removed afterwards.
 */
async function checkParlaySlipReload(browser) {
  const context = await browser.newContext({ timezoneId: TIMEZONE, locale: "en-US" });
  const parlay = await context.newPage();
  const problems = [];
  const legCount = () => parlay.locator("[data-remove-leg]").count();
  try {
    await parlay.goto(BASE_URL + "/", { waitUntil: "networkidle", timeout: NAV_TIMEOUT_MS });
    await parlay.evaluate((key) => localStorage.removeItem(key), SLIP_KEY);
    await parlay.goto(BASE_URL + "/parlay", { waitUntil: "networkidle", timeout: NAV_TIMEOUT_MS });
    if ((await legCount()) !== 0) problems.push("slip not empty at the start");

    // Another tab adds a leg.
    const fightTab = await context.newPage();
    await fightTab.goto(BASE_URL + "/events/1/fights/1", { waitUntil: "networkidle", timeout: NAV_TIMEOUT_MS });
    await fightTab.getByRole("button", { name: /ADD TO PARLAY/ }).first().click();
    await fightTab.waitForFunction((key) => (JSON.parse(localStorage.getItem(key) || "[]") || []).length === 1, SLIP_KEY, {
      timeout: 10_000,
    });
    await parlay.locator("[data-remove-leg]").first().waitFor({ timeout: 5000 }).catch(() => {});
    const afterOtherTab = await legCount();
    if (afterOtherTab !== 1) problems.push(`open /parlay shows ${afterOtherTab} legs after ADD TO PARLAY in another tab (expected 1)`);
    await fightTab.close();

    // A write in the parlay page's own window: only SLIP_CHANGE_EVENT tells it.
    await parlay.evaluate(
      ([key, value, eventName]) => {
        localStorage.setItem(key, value);
        window.dispatchEvent(new CustomEvent(eventName, { detail: { legs: 2 } }));
      },
      [SLIP_KEY, JSON.stringify(TWO_LEG_SLIP), SLIP_CHANGE_EVENT]
    );
    await parlay
      .waitForFunction(() => document.querySelectorAll("[data-remove-leg]").length === 2, null, { timeout: 5000 })
      .catch(() => {});
    const afterEvent = await legCount();
    if (afterEvent !== 2) problems.push(`/parlay shows ${afterEvent} legs after a same-window write and SLIP_CHANGE_EVENT (expected 2)`);
  } catch (err) {
    problems.push(`exception: ${String(err && err.message ? err.message : err).split("\n")[0]}`);
  } finally {
    await parlay.evaluate((key) => localStorage.removeItem(key), SLIP_KEY).catch(() => {});
    await context.close();
  }
  return problems;
}

const BEHAVIOUR_CHECKS = [
  { name: "home refresh reset timer", run: checkRefreshResetTimer },
  { name: "home single /api/status poll", run: checkSingleStatusPoll },
  { name: "parlay edge precision and colour", run: checkParlayEdgeDisplay },
  { name: "parlay slip reloads on SLIP_CHANGE_EVENT and other-tab writes", run: checkParlaySlipReload },
];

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
    for (const check of BEHAVIOUR_CHECKS) {
      checks += 1;
      const problems = await check.run(browser);
      if (problems.length === 0) {
        console.log(`PASS ${check.name}`);
      } else {
        failures += 1;
        console.log(`FAIL ${check.name}`);
        for (const p of [...new Set(problems)]) console.log(`     - ${p}`);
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
