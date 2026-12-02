import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openRawDb, setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";

const dbFile = setupSeededDb();

interface SseEvent {
  type: string;
  key?: string;
  status?: string;
  run_status?: string;
  skip_reason?: string | null;
  message?: string | null;
  skipped?: string[];
  results?: { key: string; status: string; run_status: string }[];
}

function events(text: string): SseEvent[] {
  return text
    .split("\n\n")
    .map((chunk) => chunk.replace(/^data: /, "").trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as SseEvent);
}

/**
 * A stand-in for the venv Python: a shell script that answers per scraper
 * script the way RunStats.finish() would (or crashes for critics).
 */
function fakePython(): string {
  const dir = process.env.UFC_TEST_TMPDIR!;
  const file = path.join(dir, `fake-python-${process.pid}.sh`);
  fs.writeFileSync(
    file,
    `#!/bin/sh
emit() { echo "UFC_RUN_RESULT {\\"scraper\\": \\"$1\\", \\"status\\": \\"$2\\", \\"exit_code\\": 0, \\"skip_reason\\": $3, \\"message\\": \\"origin=$UFC_RUN_ORIGIN\\", \\"recorded\\": true}"; }
case "$1" in
  scrape_events.py) echo "INFO events"; emit events success null ;;
  scrape_fighters.py) emit fighters partial null ;;
  scrape_social.py) emit social success null ;;
  scrape_critics.py) echo "Traceback: boom" >&2; exit 1 ;;
  analyze.py) emit analyze skipped '"ANTHROPIC_API_KEY not set"' ;;
esac
`,
    { mode: 0o755 }
  );
  return file;
}

function refreshRows() {
  const raw = openRawDb(dbFile());
  try {
    return raw
      .prepare("SELECT scraper, origin, status, message FROM scraper_runs WHERE origin = 'refresh' ORDER BY id")
      .all() as { scraper: string; origin: string; status: string; message: string | null }[];
  } finally {
    raw.close();
  }
}

const ORIGINAL_PYTHON = process.env.SCRAPER_PYTHON;
afterEach(() => {
  if (ORIGINAL_PYTHON === undefined) delete process.env.SCRAPER_PYTHON;
  else process.env.SCRAPER_PYTHON = ORIGINAL_PYTHON;
});

async function runRefresh() {
  const { POST } = await import("@/app/api/refresh/route");
  const res = await callRoute<string>(POST, "/api/refresh", {}, { method: "POST" });
  expect(res.status).toBe(200);
  return events(String(res.body));
}

describe("POST /api/refresh run status", () => {
  it("reports each script's recorded status and records crashes", async () => {
    process.env.SCRAPER_PYTHON = fakePython();
    const evs = await runRefresh();
    const steps = Object.fromEntries(
      evs.filter((e) => e.type === "step_complete").map((e) => [e.key, e])
    );
    expect(steps.events).toMatchObject({ status: "success", run_status: "success", message: "origin=refresh" });
    expect(steps.fighters).toMatchObject({ status: "success", run_status: "partial" });
    expect(steps.critics).toMatchObject({ status: "error", run_status: "failed" });
    expect(steps.analyze).toMatchObject({
      status: "success",
      run_status: "skipped",
      skip_reason: "ANTHROPIC_API_KEY not set",
    });
    const done = evs.find((e) => e.type === "done")!;
    expect(done.status).toBe("partial");
    expect(done.skipped).toEqual(["analyze"]);

    // The scripts record their own rows; the route only records the crash.
    const rows = refreshRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ scraper: "critics", status: "failed" });
  });

  it("records a failed run per step when Python cannot be spawned", async () => {
    process.env.SCRAPER_PYTHON = path.join(process.env.UFC_TEST_TMPDIR!, "no-such-python");
    const before = refreshRows().length;
    const evs = await runRefresh();
    const completes = evs.filter((e) => e.type === "step_complete");
    expect(completes).toHaveLength(5);
    for (const e of completes) expect(e).toMatchObject({ status: "error", run_status: "failed" });
    const rows = refreshRows().slice(before);
    expect(rows.map((r) => r.scraper)).toEqual(["events", "fighters", "social", "critics", "analyze"]);
    for (const r of rows) {
      expect(r.status).toBe("failed");
      expect(r.message).toMatch(/could not start Python \(ENOENT\)/);
    }

    const { GET } = await import("@/app/api/status/route");
    const status = await callRoute<{ overall: string; scrapers: { state: string; latest: { origin: string } }[] }>(
      GET,
      "/api/status"
    );
    expect(status.body.overall).toBe("failed");
    for (const s of status.body.scrapers) {
      expect(s.state).toBe("failed");
      expect(s.latest.origin).toBe("refresh");
    }
  });
});

describe("POST /api/refresh unrecorded runs", () => {
  it("records a row when a script reports recorded: false", async () => {
    // Each script finished but could not insert its own row (locked DB).
    const dir = process.env.UFC_TEST_TMPDIR!;
    const file = path.join(dir, `unrecorded-python-${process.pid}.sh`);
    fs.writeFileSync(
      file,
      `#!/bin/sh
emit() { echo "UFC_RUN_RESULT {\\"scraper\\": \\"$1\\", \\"status\\": \\"$2\\", \\"exit_code\\": $3, \\"skip_reason\\": null, \\"message\\": \\"$4\\", \\"recorded\\": false, \\"counts\\": {\\"inserted\\": 1, \\"updated\\": 2, \\"unchanged\\": 3, \\"skipped\\": 4, \\"failed\\": 5}}"; }
case "$1" in
  scrape_events.py) emit events success 0 "" ;;
  scrape_fighters.py) emit fighters partial 0 "2 failed" ;;
  scrape_social.py) emit social success 0 "" ;;
  scrape_critics.py) emit critics failed 1 "all sources down"; exit 1 ;;
  analyze.py) emit analyze success 0 "" ;;
esac
`,
      { mode: 0o755 }
    );
    process.env.SCRAPER_PYTHON = file;
    const before = refreshRows().length;
    await runRefresh();
    const rows = refreshRows().slice(before);
    expect(rows.map((r) => [r.scraper, r.status])).toEqual([
      ["events", "success"],
      ["fighters", "partial"],
      ["social", "success"],
      ["critics", "failed"],
      ["analyze", "success"],
    ]);
    expect(rows[1].message).toBe("2 failed");
    expect(rows[3].message).toBe("all sources down");

    const raw = openRawDb(dbFile());
    try {
      const counts = raw
        .prepare(
          `SELECT inserted, updated, unchanged, skipped, failed FROM scraper_runs
           WHERE origin = 'refresh' AND scraper = 'fighters' ORDER BY id DESC LIMIT 1`
        )
        .get();
      expect(counts).toEqual({ inserted: 1, updated: 2, unchanged: 3, skipped: 4, failed: 5 });
    } finally {
      raw.close();
    }
  });
});

describe("POST /api/refresh same-origin guard", () => {
  it("refuses cross-site requests (403) without running any step", async () => {
    // A script that would leave a marker file if any step ran.
    const marker = path.join(process.env.UFC_TEST_TMPDIR!, `refresh-ran-${process.pid}`);
    const script = path.join(process.env.UFC_TEST_TMPDIR!, `marker-python-${process.pid}.sh`);
    fs.writeFileSync(script, `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
    process.env.SCRAPER_PYTHON = script;
    const before = refreshRows().length;

    const { POST } = await import("@/app/api/refresh/route");
    // What an auto-submitting form on another website sends.
    const form = await callRoute(POST, "/api/refresh", {}, {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "content-type": "application/x-www-form-urlencoded",
        "sec-fetch-site": "cross-site",
      },
    });
    expect(form.status).toBe(403);
    expect(form.body).toEqual({ error: "Cross-origin request refused" });
    const site = await callRoute(POST, "/api/refresh", {}, {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(site.status).toBe(403);
    expect(fs.existsSync(marker)).toBe(false);
    expect(refreshRows()).toHaveLength(before);

    // The home page's own fetch: same origin, so it streams the run.
    const same = await callRoute<string>(POST, "/api/refresh", {}, {
      method: "POST",
      headers: { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" },
    });
    expect(same.status).toBe(200);
    expect(events(String(same.body)).at(-1)?.type).toBe("done");
    expect(fs.existsSync(marker)).toBe(true);
  });
});
