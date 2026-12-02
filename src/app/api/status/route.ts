import { getDb } from "@/lib/db";
import { jsonOk, withErrorHandling } from "@/lib/api";
import {
  SCRAPERS,
  SCRAPER_LABELS,
  STALE_AFTER_HOURS,
  isRunStatus,
  isStale,
  newestIso,
  overallState,
  scraperState,
  sqliteToIso,
  type RunSummary,
  type ScraperKey,
  type ScraperStatus,
  type StatusResponse,
} from "@/lib/freshness";

interface RunRow {
  id: number;
  scraper: string;
  origin: string;
  status: string;
  started_at: string | null;
  finished_at: string | null;
  inserted: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
  message: string | null;
}

// Newest row each scraper writes. Read defensively: a table or column
// missing on an old database yields null rather than a 500.
const DATA_UPDATED_SQL: Record<ScraperKey, string> = {
  events: "SELECT MAX(COALESCE(updated_at, created_at)) AS ts FROM events",
  fighters: "SELECT MAX(COALESCE(updated_at, created_at)) AS ts FROM fighters",
  social: "SELECT MAX(fetched_at) AS ts FROM social_posts",
  critics: "SELECT MAX(created_at) AS ts FROM predictions WHERE source_type = 'critic'",
  analyze: "SELECT MAX(created_at) AS ts FROM predictions WHERE source_type = 'ai'",
};

function toSummary(row: RunRow | undefined): RunSummary | null {
  if (!row || !isRunStatus(row.status)) return null;
  return {
    id: row.id,
    status: row.status,
    origin: row.origin,
    started_at: sqliteToIso(row.started_at),
    finished_at: sqliteToIso(row.finished_at),
    inserted: row.inserted,
    updated: row.updated,
    unchanged: row.unchanged,
    skipped: row.skipped,
    failed: row.failed,
    message: row.message,
  };
}

/**
 * GET /api/status: latest run per scraper, when each last saved data
 * (success or partial), the newest stored row per scraper and staleness
 * against STALE_AFTER_HOURS. All timestamps are ISO 8601 UTC.
 */
async function getStatus() {
  const db = getDb();
  const now = new Date();

  // "Latest" is the highest id: rows are inserted when a run finishes.
  const latestStmt = db.prepare(
    "SELECT * FROM scraper_runs WHERE scraper = ? ORDER BY id DESC LIMIT 1"
  );
  const lastGoodStmt = db.prepare(
    `SELECT MAX(finished_at) AS ts FROM scraper_runs
     WHERE scraper = ? AND status IN ('success', 'partial')`
  );

  const scrapers: ScraperStatus[] = SCRAPERS.map((scraper) => {
    const latest = toSummary(latestStmt.get(scraper) as RunRow | undefined);
    const lastGood = lastGoodStmt.get(scraper) as { ts: string | null } | undefined;
    const lastSuccessAt = sqliteToIso(lastGood?.ts ?? null);
    let dataUpdatedAt: string | null = null;
    try {
      const row = db.prepare(DATA_UPDATED_SQL[scraper]).get() as { ts: string | null } | undefined;
      dataUpdatedAt = sqliteToIso(row?.ts ?? null);
    } catch {
      dataUpdatedAt = null;
    }
    const state = scraperState(scraper, latest?.status, lastSuccessAt, now);
    return {
      scraper,
      label: SCRAPER_LABELS[scraper],
      stale_after_hours: STALE_AFTER_HOURS[scraper],
      latest,
      last_success_at: lastSuccessAt,
      data_updated_at: dataUpdatedAt,
      stale: isStale(scraper, lastSuccessAt, now),
      state,
    };
  });

  const body: StatusResponse = {
    generated_at: now.toISOString(),
    last_sync_at: newestIso(scrapers.map((s) => s.last_success_at)),
    overall: overallState(scrapers, now),
    scrapers,
  };
  return jsonOk(body);
}

export const GET = withErrorHandling("GET /api/status", getStatus);
