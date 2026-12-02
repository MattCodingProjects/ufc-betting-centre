import { execFile } from "child_process";
import { promisify } from "util";
import path from "path";

const execFileAsync = promisify(execFile);

const STEPS = [
  { key: "events", name: "Scraping events", script: "scrape_events.py" },
  { key: "fighters", name: "Scraping fighter stats", script: "scrape_fighters.py" },
  { key: "social", name: "Fetching social posts", script: "scrape_social.py" },
  { key: "critics", name: "Scraping critic picks", script: "scrape_critics.py" },
  { key: "analyze", name: "Generating AI analysis", script: "analyze.py" },
] as const;

// The error detail sent over SSE is capped to its last 2 KB; the full text
// still goes to the server log.
const ERROR_TAIL_BYTES = 2048;

// One refresh at a time: the scrapers all write to one SQLite file. The flag
// lives on globalThis so a dev-mode module reload does not reset it while a
// run is still in flight.
const lock = globalThis as typeof globalThis & { __ufcRefreshRunning?: boolean };

function tail(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= maxBytes) return text;
  // Drop a possibly split leading UTF-8 sequence.
  return "..." + bytes.subarray(bytes.length - maxBytes).toString("utf8").replace(/^�+/, "");
}

export async function POST() {
  if (lock.__ufcRefreshRunning) {
    return Response.json({ error: "Refresh already running" }, { status: 409 });
  }
  lock.__ufcRefreshRunning = true;

  const scraperDir = path.join(process.cwd(), "scraper");
  const pythonPath =
    process.platform === "win32"
      ? path.join(scraperDir, "venv", "Scripts", "python.exe")
      : path.join(scraperDir, "venv", "bin", "python3");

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

        const results: { key: string; step: string; status: string; error?: string }[] = [];

        for (let i = 0; i < STEPS.length; i++) {
          const step = STEPS[i];
          send({
            type: "progress",
            key: step.key,
            step: i + 1,
            total: STEPS.length,
            name: step.name,
          });

          try {
            console.log(`[Refresh] ${step.name}...`);
            const { stdout, stderr } = await execFileAsync(
              pythonPath,
              [step.script],
              {
                cwd: scraperDir,
                timeout: 600000,
                maxBuffer: 16 * 1024 * 1024,
                env: {
                  ...process.env,
                  PYTHONPATH: scraperDir,
                  PYTHONIOENCODING: "utf-8",
                },
              }
            );
            if (stdout) console.log(stdout);
            if (stderr) console.error(stderr);
            results.push({ key: step.key, step: step.name, status: "success" });

            send({
              type: "step_complete",
              key: step.key,
              step: i + 1,
              total: STEPS.length,
              name: step.name,
              status: "success",
            });
          } catch (err) {
            const error = err as { message?: string; stderr?: string; stdout?: string };
            const detail = [error.message, error.stderr, error.stdout]
              .filter(Boolean)
              .join("\n");
            console.error(`[Refresh] ${step.name} failed:`, detail);
            const shortDetail = tail(detail, ERROR_TAIL_BYTES);
            results.push({
              key: step.key,
              step: step.name,
              status: "error",
              error: shortDetail,
            });

            send({
              type: "step_complete",
              key: step.key,
              step: i + 1,
              total: STEPS.length,
              name: step.name,
              status: "error",
              error: shortDetail,
            });
          }
        }

        const allSuccess = results.every((r) => r.status === "success");
        send({
          type: "done",
          status: allSuccess ? "complete" : "partial",
          results,
        });
      } finally {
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
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
