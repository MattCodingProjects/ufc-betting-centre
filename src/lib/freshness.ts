/**
 * Data freshness: scraper run status, timestamps and staleness.
 *
 * SQLite `datetime('now')` strings ("2026-12-02 16:41:39") are UTC without a
 * zone. `new Date("2026-12-02 16:41:39")` would read them as local time, so
 * parseSqliteUtc() turns them into "2026-12-02T16:41:39Z" first. Pure module:
 * used by /api/status, /api/refresh, the Navbar and the FreshnessStrip.
 */

export const SCRAPERS = ["events", "fighters", "social", "critics", "analyze"] as const;
export type ScraperKey = (typeof SCRAPERS)[number];

export const SCRAPER_LABELS: Record<ScraperKey, string> = {
  events: "EVENTS",
  fighters: "FIGHTERS",
  social: "SOCIAL",
  critics: "CRITICS",
  analyze: "AI",
};

/** A scraper's data counts as stale once its last good run is older than this. */
export const STALE_AFTER_HOURS: Record<ScraperKey, number> = {
  events: 24,
  fighters: 7 * 24,
  social: 12,
  critics: 24,
  analyze: 24,
};

export const RUN_STATUSES = ["success", "partial", "failed", "skipped"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export function isScraperKey(value: unknown): value is ScraperKey {
  return typeof value === "string" && (SCRAPERS as readonly string[]).includes(value);
}

export function isRunStatus(value: unknown): value is RunStatus {
  return typeof value === "string" && (RUN_STATUSES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Timestamps
// ---------------------------------------------------------------------------

const SQLITE_DATETIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/;
const HAS_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/**
 * Parses a SQLite UTC timestamp ("YYYY-MM-DD HH:MM:SS", optional fraction)
 * as UTC. Strings that already carry a zone ("...Z", "+02:00") are parsed as
 * given. A bare date ("YYYY-MM-DD") is UTC midnight. Returns null for empty
 * or unparseable input.
 */
export function parseSqliteUtc(value: string | null | undefined): Date | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  let iso: string;
  const m = SQLITE_DATETIME.exec(text);
  if (m) {
    iso = `${m[1]}T${m[2]}Z`;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    iso = `${text}T00:00:00Z`;
  } else if (HAS_ZONE.test(text)) {
    iso = text.replace(" ", "T");
  } else {
    return null;
  }
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** ISO 8601 UTC ("2026-12-02T16:41:39.000Z") for a SQLite timestamp, or null. */
export function sqliteToIso(value: string | null | undefined): string | null {
  return parseSqliteUtc(value)?.toISOString() ?? null;
}

/** A Date in SQLite's datetime('now') format: "YYYY-MM-DD HH:MM:SS" (UTC). */
export function toSqliteUtc(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * "JUST NOW", "5 MIN AGO", "2 H AGO", "3 D AGO" for an elapsed time in ms.
 * Minutes are spelled MIN, never a bare M that could read as months.
 */
export function formatAge(ms: number): string {
  if (!Number.isFinite(ms) || ms < MINUTE) return "JUST NOW";
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} MIN AGO`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} H AGO`;
  return `${Math.floor(ms / DAY)} D AGO`;
}

/** formatAge from a timestamp (SQLite or ISO) to `now`; null when unknown. */
export function ageLabel(
  value: string | null | undefined,
  now: Date | number = Date.now()
): string | null {
  const d = parseSqliteUtc(value);
  if (!d) return null;
  const nowMs = typeof now === "number" ? now : now.getTime();
  return formatAge(nowMs - d.getTime());
}

// ---------------------------------------------------------------------------
// /api/status payload and derived states
// ---------------------------------------------------------------------------

export interface RunSummary {
  id: number;
  status: RunStatus;
  origin: string;
  /** ISO 8601 UTC */
  started_at: string | null;
  /** ISO 8601 UTC */
  finished_at: string | null;
  inserted: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
  message: string | null;
}

export interface ScraperStatus {
  scraper: ScraperKey;
  label: string;
  stale_after_hours: number;
  /** Latest run of this scraper, or null when it never ran. */
  latest: RunSummary | null;
  /** ISO 8601 UTC finish of the latest run that saved data (success or partial). */
  last_success_at: string | null;
  /** ISO 8601 UTC of the newest row the scraper writes (entity timestamp). */
  data_updated_at: string | null;
  stale: boolean;
  state: FreshnessState;
}

export interface StatusResponse {
  /** ISO 8601 UTC server time when the payload was built. */
  generated_at: string;
  /** Newest last_success_at over all scrapers (ISO), or null: never synced. */
  last_sync_at: string | null;
  overall: OverallState;
  scrapers: ScraperStatus[];
}

/**
 * Per-scraper display state.
 *  fresh:   latest run succeeded and the last good run is within the threshold
 *  partial: latest run saved data but some items failed
 *  skipped: latest run deliberately did nothing (e.g. no API key)
 *  failed:  latest run failed
 *  stale:   latest run succeeded but the last good run is older than the threshold
 *  never:   no run recorded
 */
export type FreshnessState = "fresh" | "partial" | "skipped" | "failed" | "stale" | "never";

/** Navbar state: red failed, gold stale, teal fresh, grey never synced. */
export type OverallState = "fresh" | "stale" | "failed" | "never";

export function isStale(
  scraper: ScraperKey,
  lastSuccessAt: string | null | undefined,
  now: Date | number = Date.now()
): boolean {
  const d = parseSqliteUtc(lastSuccessAt);
  if (!d) return true;
  const nowMs = typeof now === "number" ? now : now.getTime();
  return nowMs - d.getTime() > STALE_AFTER_HOURS[scraper] * HOUR;
}

export function scraperState(
  scraper: ScraperKey,
  latestStatus: RunStatus | null | undefined,
  lastSuccessAt: string | null | undefined,
  now: Date | number = Date.now()
): FreshnessState {
  if (!latestStatus) return "never";
  if (latestStatus === "failed") return "failed";
  if (latestStatus === "skipped") return "skipped";
  if (latestStatus === "partial") return "partial";
  return isStale(scraper, lastSuccessAt, now) ? "stale" : "fresh";
}

/**
 * Overall state for the Navbar: never when nothing ever saved data, failed
 * when any scraper's latest run failed, stale when any scraper's data is
 * older than its threshold, else fresh.
 */
export function overallState(
  scrapers: Pick<ScraperStatus, "scraper" | "latest" | "last_success_at">[],
  now: Date | number = Date.now()
): OverallState {
  if (!scrapers.some((s) => parseSqliteUtc(s.last_success_at))) return "never";
  if (scrapers.some((s) => s.latest?.status === "failed")) return "failed";
  if (scrapers.some((s) => isStale(s.scraper, s.last_success_at, now))) return "stale";
  return "fresh";
}

/** Newest timestamp of a list (SQLite or ISO), as ISO; null when none parse. */
export function newestIso(values: (string | null | undefined)[]): string | null {
  let best: Date | null = null;
  for (const v of values) {
    const d = parseSqliteUtc(v);
    if (d && (!best || d > best)) best = d;
  }
  return best ? best.toISOString() : null;
}

/** Tailwind text colour per state (existing ufc-* tokens only). */
export const STATE_TEXT: Record<FreshnessState | OverallState, string> = {
  fresh: "text-ufc-teal",
  partial: "text-ufc-gold",
  skipped: "text-ufc-gold",
  stale: "text-ufc-gold",
  failed: "text-ufc-red",
  never: "text-ufc-gray-2",
};

export const STATE_BG: Record<FreshnessState | OverallState, string> = {
  fresh: "bg-ufc-teal",
  partial: "bg-ufc-gold",
  skipped: "bg-ufc-gold",
  stale: "bg-ufc-gold",
  failed: "bg-ufc-red",
  never: "bg-ufc-gray-2",
};

export const STATE_LABEL: Record<FreshnessState, string> = {
  fresh: "OK",
  partial: "PARTIAL",
  skipped: "SKIPPED",
  failed: "FAILED",
  stale: "STALE",
  never: "NEVER",
};

/** Short upper-case reason for a skipped step: "NO API KEY", "NO FIGHTS". */
export function skipLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  if (/api[_ ]?key|auth[_ ]?token/i.test(reason)) return "NO API KEY";
  if (/no fights/i.test(reason)) return "NO FIGHTS";
  const text = reason.trim().toUpperCase();
  return text.length > 40 ? `${text.slice(0, 37)}...` : text;
}

// ---------------------------------------------------------------------------
// Scraper result line (printed by scraper/common.py RunStats.finish)
// ---------------------------------------------------------------------------

export const RUN_RESULT_PREFIX = "UFC_RUN_RESULT ";

export const RUN_COUNT_FIELDS = ["inserted", "updated", "unchanged", "skipped", "failed"] as const;
export type RunCounts = Record<(typeof RUN_COUNT_FIELDS)[number], number>;

export interface RunResult {
  scraper: string;
  status: RunStatus;
  exit_code: number | null;
  skip_reason: string | null;
  message: string | null;
  recorded: boolean;
  /** Row counts of the run, or null when the line has none (older scripts). */
  counts: RunCounts | null;
}

function parseCounts(raw: unknown): RunCounts | null {
  if (!raw || typeof raw !== "object") return null;
  const counts = {} as RunCounts;
  for (const field of RUN_COUNT_FIELDS) {
    const value = (raw as Record<string, unknown>)[field];
    if (!Number.isSafeInteger(value) || (value as number) < 0) return null;
    counts[field] = value as number;
  }
  return counts;
}

/** Removes UFC_RUN_RESULT lines (machine-readable, noise in error text). */
export function stripRunResult(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith(RUN_RESULT_PREFIX))
    .join("\n");
}

/**
 * Finds the last `UFC_RUN_RESULT {json}` line in a scraper's stdout. This is
 * the status the script computed and recorded in scraper_runs; reading it
 * from the process output (instead of re-reading the table) ties it to this
 * exact process and still works when recording was disabled or the database
 * was locked. Returns null when there is no valid line (crash, kill).
 */
export function parseRunResult(stdout: string | null | undefined): RunResult | null {
  if (!stdout) return null;
  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line.startsWith(RUN_RESULT_PREFIX)) continue;
    try {
      const raw = JSON.parse(line.slice(RUN_RESULT_PREFIX.length)) as Record<string, unknown>;
      if (!raw || typeof raw !== "object" || !isRunStatus(raw.status)) continue;
      return {
        scraper: String(raw.scraper ?? ""),
        status: raw.status,
        exit_code: typeof raw.exit_code === "number" ? raw.exit_code : null,
        skip_reason: typeof raw.skip_reason === "string" ? raw.skip_reason : null,
        message: typeof raw.message === "string" ? raw.message : null,
        recorded: raw.recorded === true,
        counts: parseCounts(raw.counts),
      };
    } catch {
      continue;
    }
  }
  return null;
}
