import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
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

describe("POST /api/refresh cross-process lock", () => {
  const lockFile = () => `${dbFile()}.refresh.lock`;

  /** A script that leaves a marker and reports whether the lock file exists. */
  function lockProbePython(marker: string): string {
    const file = path.join(process.env.UFC_TEST_TMPDIR!, `lock-python-${process.pid}.sh`);
    fs.writeFileSync(
      file,
      `#!/bin/sh
touch "${marker}"
if grep -q '"origin":"refresh"' "$UFC_DB_PATH.refresh.lock" 2>/dev/null; then held=yes; else held=no; fi
echo "UFC_RUN_RESULT {\\"scraper\\": \\"x\\", \\"status\\": \\"success\\", \\"exit_code\\": 0, \\"skip_reason\\": null, \\"message\\": \\"lock=$held\\", \\"recorded\\": true}"
`,
      { mode: 0o755 }
    );
    return file;
  }

  afterEach(() => {
    fs.rmSync(lockFile(), { force: true });
  });

  it("answers 409 without running a step while another process holds the lock", async () => {
    const marker = path.join(process.env.UFC_TEST_TMPDIR!, `lock-ran-${process.pid}-a`);
    process.env.SCRAPER_PYTHON = lockProbePython(marker);
    // A scheduled run_all.py in a live process (this one) took the lock.
    const held = JSON.stringify({
      pid: process.pid,
      origin: "schedule",
      started_at: new Date().toISOString(),
      host: os.hostname(),
      token: "someone-else",
    });
    fs.writeFileSync(lockFile(), held);

    const { POST } = await import("@/app/api/refresh/route");
    const res = await callRoute(POST, "/api/refresh", {}, { method: "POST" });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "Refresh already running" });
    expect(fs.existsSync(marker)).toBe(false);
    // The other run's lock is left alone.
    expect(fs.readFileSync(lockFile(), "utf8")).toBe(held);
    // The in-memory flag was not left set by the refused request.
    const lock = globalThis as typeof globalThis & { __ufcRefreshRunning?: boolean };
    expect(lock.__ufcRefreshRunning).toBe(false);
  });

  it("holds the lock file during the run and removes it afterwards", async () => {
    const marker = path.join(process.env.UFC_TEST_TMPDIR!, `lock-ran-${process.pid}-b`);
    process.env.SCRAPER_PYTHON = lockProbePython(marker);
    const evs = await runRefresh();
    const completes = evs.filter((e) => e.type === "step_complete");
    expect(completes).toHaveLength(5);
    for (const e of completes) expect(e.message).toBe("lock=yes");
    expect(fs.existsSync(lockFile())).toBe(false);
  });

  it("breaks a stale lock (dead pid, or untouched for 30 minutes)", async () => {
    const { POST } = await import("@/app/api/refresh/route");
    process.env.SCRAPER_PYTHON = lockProbePython(
      path.join(process.env.UFC_TEST_TMPDIR!, `lock-ran-${process.pid}-c`)
    );

    // Untouched for 31 minutes, even though its pid (this process) is alive.
    fs.writeFileSync(
      lockFile(),
      JSON.stringify({ pid: process.pid, origin: "schedule", started_at: "x", host: os.hostname(), token: "t" })
    );
    const old = new Date(Date.now() - 31 * 60 * 1000);
    fs.utimesSync(lockFile(), old, old);
    expect((await callRoute(POST, "/api/refresh", {}, { method: "POST" })).status).toBe(200);
    expect(fs.existsSync(lockFile())).toBe(false);

    // Fresh, but its process is gone (POSIX pid check).
    fs.writeFileSync(
      lockFile(),
      JSON.stringify({ pid: deadPid(), origin: "schedule", started_at: "x", host: os.hostname(), token: "t" })
    );
    expect((await callRoute(POST, "/api/refresh", {}, { method: "POST" })).status).toBe(200);
    expect(fs.existsSync(lockFile())).toBe(false);
  });

  it("passes the scripts an absolute database path when UFC_DB_PATH is relative", async () => {
    const file = path.join(process.env.UFC_TEST_TMPDIR!, `db-probe-python-${process.pid}.sh`);
    fs.writeFileSync(
      file,
      `#!/bin/sh
if grep -q '"origin":"refresh"' "$UFC_DB_PATH.refresh.lock" 2>/dev/null; then held=yes; else held=no; fi
echo "UFC_RUN_RESULT {\\"scraper\\": \\"x\\", \\"status\\": \\"success\\", \\"exit_code\\": 0, \\"skip_reason\\": null, \\"message\\": \\"lock=$held db=$UFC_DB_PATH\\", \\"recorded\\": true}"
`,
      { mode: 0o755 }
    );
    process.env.SCRAPER_PYTHON = file;
    const absolute = dbFile();
    // Relative to the server's cwd, as getDb() opens it; the scripts run from scraper/.
    const relative = path.relative(process.cwd(), absolute);
    expect(path.isAbsolute(relative)).toBe(false);
    process.env.UFC_DB_PATH = relative;
    try {
      const evs = await runRefresh();
      const completes = evs.filter((e) => e.type === "step_complete");
      expect(completes).toHaveLength(5);
      for (const e of completes) expect(e.message).toBe(`lock=yes db=${absolute}`);
      expect(fs.existsSync(lockFile())).toBe(false);
    } finally {
      process.env.UFC_DB_PATH = absolute;
    }
  });

  it("keeps a plan event identical to the shared step list", async () => {
    process.env.SCRAPER_PYTHON = lockProbePython(
      path.join(process.env.UFC_TEST_TMPDIR!, `lock-ran-${process.pid}-d`)
    );
    const evs = await runRefresh();
    expect(evs[0]).toEqual({
      type: "plan",
      steps: [
        { key: "events", name: "Scraping events" },
        { key: "fighters", name: "Scraping fighter stats" },
        { key: "social", name: "Fetching social posts" },
        { key: "critics", name: "Scraping critic picks" },
        { key: "analyze", name: "Generating AI analysis" },
      ],
    });
  });
});

/** The pid of a process that has already exited. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", ""]);
  return child.pid!;
}
