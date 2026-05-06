import { NextResponse } from "next/server";
import { exec } from "child_process";
import { promisify } from "util";
import path from "path";

const execAsync = promisify(exec);

export async function POST() {
  const scraperDir = path.join(process.cwd(), "scraper");
  const pythonPath = path.join(scraperDir, "venv", "bin", "python3");

  const steps = [
    { name: "Scraping events", script: "scrape_events.py" },
    { name: "Scraping fighter stats", script: "scrape_fighters.py" },
    { name: "Fetching social posts", script: "scrape_social.py" },
    { name: "Generating AI analysis", script: "analyze.py" },
  ];

  const results: { step: string; status: string; error?: string }[] = [];

  for (const step of steps) {
    try {
      console.log(`[Refresh] ${step.name}...`);
      const { stdout, stderr } = await execAsync(
        `${pythonPath} ${step.script}`,
        {
          cwd: scraperDir,
          timeout: 120000,
          env: {
            ...process.env,
            PYTHONPATH: scraperDir,
          },
        }
      );
      if (stdout) console.log(stdout);
      if (stderr) console.error(stderr);
      results.push({ step: step.name, status: "success" });
    } catch (error: any) {
      console.error(`[Refresh] ${step.name} failed:`, error.message);
      results.push({
        step: step.name,
        status: "error",
        error: error.message,
      });
      // Continue with remaining steps even if one fails
    }
  }

  const allSuccess = results.every((r) => r.status === "success");

  return NextResponse.json({
    status: allSuccess ? "complete" : "partial",
    results,
  });
}
