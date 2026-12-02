import { execFile } from "child_process";
import { promisify } from "util";
import path from "path";

const execFileAsync = promisify(execFile);

export async function POST() {
  const scraperDir = path.join(process.cwd(), "scraper");
  const pythonPath =
    process.platform === "win32"
      ? path.join(scraperDir, "venv", "Scripts", "python.exe")
      : path.join(scraperDir, "venv", "bin", "python3");

  const steps = [
    { name: "Scraping events", script: "scrape_events.py" },
    { name: "Scraping fighter stats", script: "scrape_fighters.py" },
    { name: "Fetching social posts", script: "scrape_social.py" },
    { name: "Scraping critic picks", script: "scrape_critics.py" },
    { name: "Generating AI analysis", script: "analyze.py" },
  ];

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      function send(data: object) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      }

      const results: { step: string; status: string; error?: string }[] = [];

      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        send({
          type: "progress",
          step: i + 1,
          total: steps.length,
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
          results.push({ step: step.name, status: "success" });

          send({
            type: "step_complete",
            step: i + 1,
            total: steps.length,
            name: step.name,
            status: "success",
          });
        } catch (err) {
          const error = err as { message?: string; stderr?: string; stdout?: string };
          const detail = [error.message, error.stderr, error.stdout]
            .filter(Boolean)
            .join("\n");
          console.error(`[Refresh] ${step.name} failed:`, detail);
          results.push({
            step: step.name,
            status: "error",
            error: detail,
          });

          send({
            type: "step_complete",
            step: i + 1,
            total: steps.length,
            name: step.name,
            status: "error",
            error: detail,
          });
        }
      }

      const allSuccess = results.every((r) => r.status === "success");
      send({
        type: "done",
        status: allSuccess ? "complete" : "partial",
        results,
      });

      controller.close();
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
