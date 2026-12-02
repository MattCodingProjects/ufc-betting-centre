import { execFile } from "child_process";
import { promisify } from "util";
import path from "path";
import { jsonError, requireSameOrigin, withErrorHandling } from "@/lib/api";
import { dbPath, getDb } from "@/lib/db";
import {
  parseRunResult,
  stripRunResult,
  toSqliteUtc,
  type RunCounts,
  type RunStatus,
} from "@/lib/freshness";
import { acquireRefreshLock, refreshLockPath, type RefreshLock } from "@/lib/refreshLock";
// The step list is shared with scraper/run_all.py (scheduled runs).
import pipeline from "../../../../scraper/steps.json";

const execFileAsync = promisify(execFile);

const STEPS: readonly { key: string; name: string; script: string }[] = pipeline.steps;
const STEP_TIMEOUT_MS = pipeline.step_timeout_seconds * 1000;

// The error detail sent over SSE is capped to its last 2 KB; the full text
// still goes to the server log.
const ERROR_TAIL_BYTES = 2048;

// One refresh at a time: the scrapers all write to one SQLite file. The flag
// lives on globalThis so a dev-mode module reload does not reset it while a
// run is still in flight. Across processes (a scheduled run_all.py, a second
// server) the lock file next to the database does the same job.
const lock = globalThis as typeof globalThis & { __ufcRefreshRunning?: boolean };

// Errors that mean the Python interpreter could not be started at all.
const SPAWN_ERROR_CODES = new Set(["ENOENT", "EACCES", "ENOTDIR", "EPERM"]);

/**
 * Records a run for a step whose script did not record one itself: Python
 * could not be spawned, it crashed or was killed before RunStats.finish, or
 * its UFC_RUN_RESULT line says `"recorded": false` (the script's own insert
 * failed, e.g. the database was locked). Best-effort like the Python side:
 * never throws, honours UFC_RECORD_RUNS=0.
 */
function recordRun(
  scraper: string,
  startedAt: Date,
  status: RunStatus,
  message: string | null,
  counts: RunCounts | null = null
): void {
  if (/^(0|false|no|off)$/i.test(process.env.UFC_RECORD_RUNS?.trim() ?? "")) return;
  const c = counts ?? { inserted: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0 };
  try {
    getDb()
      .prepare(
        `INSERT INTO scraper_runs (scraper, origin, status, started_at,
           inserted, updated, unchanged, skipped, failed, message)
         VALUES (?, 'refresh', ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        scraper,
        status,
        toSqliteUtc(startedAt),
        c.inserted,
        c.updated,
        c.unchanged,
        c.skipped,
        c.failed,
        message ? message.slice(0, 500) : null
      );
  } catch (err) {
    console.error(`[Refresh] could not record ${status} ${scraper} run:`, err);
  }
}

function tail(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= maxBytes) return text;
  // Drop a possibly split leading UTF-8 sequence.
  return "..." + bytes.subarray(bytes.length - maxBytes).toString("utf8").replace(/^�+/, "");
}

async function postRefresh(request: Request) {
  // A refresh runs every scraper for minutes; refuse cross-site triggers
  // (an auto-submitting form on another website) before taking the lock.
  const refused = requireSameOrigin(request);
  if (refused) return refused;

  if (lock.__ufcRefreshRunning) {
    return jsonError(409, "Refresh already running");
  }
  // A relative UFC_DB_PATH is relative to the server's cwd (as getDb()
  // opens it); the scripts run from scraper/, so they get the absolute path.
  const databaseFile = path.resolve(dbPath());
  const fileLock: RefreshLock | null = acquireRefreshLock(refreshLockPath(databaseFile), "refresh");
  if (!fileLock) {
    return jsonError(409, "Refresh already running");
  }
  lock.__ufcRefreshRunning = true;

  const scraperDir = path.join(process.cwd(), "scraper");
  // SCRAPER_PYTHON overrides the interpreter (tests use it to simulate a
  // missing Python or a fake script).
  const pythonPath =
    process.env.SCRAPER_PYTHON ||
    (process.platform === "win32"
      ? path.join(scraperDir, "venv", "Scripts", "python.exe")
      : path.join(scraperDir, "venv", "bin", "python3"));

  const encoder = new TextEncoder();
  let clientGone = false;

  const stream = new ReadableStream({
    async start(controller) {
      function send(data: object) {
        if (clientGone) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        } catch {
          // The client disconnected; keep running the steps so the lock
          // is only released once the scrapers have finished.
          clientGone = true;
        }
      }

      try {
        send({
          type: "plan",
          steps: STEPS.map(({ key, name }) => ({ key, name })),
        });

        const results: {
          key: string;
          step: string;
          status: string;
          run_status: RunStatus;
          skip_reason?: string | null;
          error?: string;
        }[] = [];

        for (let i = 0; i < STEPS.length; i++) {
          const step = STEPS[i];
          send({
            type: "progress",
            key: step.key,
            step: i + 1,
            total: STEPS.length,
            name: step.name,
          });

          const startedAt = new Date();
          fileLock.touch();
          try {
            console.log(`[Refresh] ${step.name}...`);
            const { stdout, stderr } = await execFileAsync(
              pythonPath,
              [step.script],
              {
                cwd: scraperDir,
                timeout: STEP_TIMEOUT_MS,
                maxBuffer: 16 * 1024 * 1024,
                env: {
                  ...process.env,
                  PYTHONPATH: scraperDir,
                  PYTHONIOENCODING: "utf-8",
                  UFC_DB_PATH: databaseFile,
                  // Rows the scripts record in scraper_runs get origin 'refresh'.
                  UFC_RUN_ORIGIN: "refresh",
                },
              }
            );
            if (stdout) console.log(stdout);
            if (stderr) console.error(stderr);
            // The script's own UFC_RUN_RESULT line carries the status it
            // recorded (success, partial or skipped on exit 0).
            const result = parseRunResult(stdout);
            const runStatus: RunStatus = result?.status ?? "success";
            const skipReason = runStatus === "skipped" ? (result?.skip_reason ?? null) : null;
            // No result line, or the script's own insert failed: record the
            // run here so /api/status still sees it.
            if (!result || !result.recorded) {
              recordRun(step.key, startedAt, runStatus, result?.message ?? null, result?.counts);
            }
            results.push({
              key: step.key,
              step: step.name,
              status: "success",
              run_status: runStatus,
              skip_reason: skipReason,
            });

            send({
              type: "step_complete",
              key: step.key,
              step: i + 1,
              total: STEPS.length,
              name: step.name,
              status: "success",
              run_status: runStatus,
              skip_reason: skipReason,
              message: result?.message ?? null,
            });
          } catch (err) {
            const error = err as {
              message?: string;
              stderr?: string;
              stdout?: string;
              code?: string | number;
            };
            // execFile's message repeats stderr; the result line is noise.
            const detail = [error.message, error.stderr, error.stdout]
              .map(stripRunResult)
              .filter(Boolean)
              .join("\n");
            console.error(`[Refresh] ${step.name} failed:`, detail);
            const shortDetail = tail(detail, ERROR_TAIL_BYTES);
            const spawnFailed =
              typeof error.code === "string" && SPAWN_ERROR_CODES.has(error.code);
            // A script that reached RunStats.finish() usually recorded its
            // run; otherwise (no Python, crash, timeout kill, or its own
            // insert failed) record it here.
            const result = spawnFailed ? null : parseRunResult(error.stdout);
            if (!result) {
              recordRun(
                step.key,
                startedAt,
                "failed",
                spawnFailed
                  ? `could not start Python (${error.code}): ${pythonPath}`
                  : tail(error.message || "step failed", 500)
              );
            } else if (!result.recorded) {
              recordRun(
                step.key,
                startedAt,
                result.status,
                result.message ?? tail(error.message || "step failed", 500),
                result.counts
              );
            }
            results.push({
              key: step.key,
              step: step.name,
              status: "error",
              run_status: "failed",
              error: shortDetail,
            });

            send({
              type: "step_complete",
              key: step.key,
              step: i + 1,
              total: STEPS.length,
              name: step.name,
              status: "error",
              run_status: "failed",
              error: shortDetail,
            });
          }
        }

        // complete: every step succeeded; partial: some step failed or saved
        // only part of its data. Skipped steps (no API key) do not count as
        // failures; `skipped` lists them for the UI.
        const allSuccess = results.every(
          (r) => r.status === "success" && r.run_status !== "partial"
        );
        send({
          type: "done",
          status: allSuccess ? "complete" : "partial",
          skipped: results.filter((r) => r.run_status === "skipped").map((r) => r.key),
          results,
        });
      } finally {
        fileLock.release();
        lock.__ufcRefreshRunning = false;
        if (!clientGone) {
          try {
            controller.close();
          } catch {
            // already closed
          }
        }
      }
    },
    cancel() {
      clientGone = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      // A progress stream for one run: never cache or replay it.
      "Cache-Control": "no-cache, no-store",
      Connection: "keep-alive",
    },
  });
}

export const POST = withErrorHandling("POST /api/refresh", postRefresh);
