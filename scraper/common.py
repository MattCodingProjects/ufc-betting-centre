"""Shared helpers for the scrapers: logging, database access, run statistics."""

import itertools
import json
import logging
import os
import sqlite3
import sys
import unicodedata
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone

import config
from migrate import apply_migrations

LOG_FORMAT = "%(asctime)s %(levelname)-7s %(name)s: %(message)s"
LOG_DATEFMT = "%Y-%m-%d %H:%M:%S"


def setup_logging(level=None):
    """Configure root logging once for a scraper process.

    Logs go to stdout (the refresh API route captures stdout and stderr and
    only looks at the exit code). Level comes from SCRAPER_LOG_LEVEL.
    """
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass
    level = level or os.environ.get("SCRAPER_LOG_LEVEL", "INFO").upper()
    logging.basicConfig(
        level=level,
        format=LOG_FORMAT,
        datefmt=LOG_DATEFMT,
        stream=sys.stdout,
        force=True,
    )
    # urllib3 is noisy at DEBUG and duplicates our own request logging.
    logging.getLogger("urllib3").setLevel(logging.WARNING)


# Letters NFKD does not decompose into base letter + combining mark.
_NON_DECOMPOSING = str.maketrans(
    {"ł": "l", "Ł": "L", "ø": "o", "Ø": "O", "đ": "d", "Đ": "D", "ß": "ss",
     "æ": "ae", "Æ": "AE", "œ": "oe", "Œ": "OE", "ı": "i", "þ": "th", "Þ": "Th"}
)


def strip_diacritics(text):
    """'Jan Błachowicz' -> 'Jan Blachowicz', 'Rębecki' -> 'Rebecki'."""
    decomposed = unicodedata.normalize("NFKD", (text or "").translate(_NON_DECOMPOSING))
    return "".join(c for c in decomposed if not unicodedata.combining(c))


# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------


def get_db(path=None, apply_schema=True):
    """Open the SQLite database in autocommit mode.

    Writes are grouped with atomic(); nothing is left in an implicit open
    transaction. The baseline schema uses CREATE ... IF NOT EXISTS so applying
    it on every connect is idempotent and lets a fresh checkout run any
    scraper; later schema changes come from database/migrations via
    migrate.apply_migrations (shared with src/lib/migrate.ts).
    """
    conn = sqlite3.connect(path or config.DB_PATH, timeout=10, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=10000")
    if apply_schema:
        with open(config.SCHEMA_PATH, encoding="utf-8") as f:
            conn.executescript(f.read())
        apply_migrations(conn)
    return conn


_savepoint_ids = itertools.count(1)


@contextmanager
def atomic(db):
    """Run a block in a transaction (or nested savepoint).

    Commits on success, rolls back only this block on error and re-raises.
    Nesting is allowed, so a per-item block inside a per-event block keeps the
    other items when one item fails.
    """
    name = f"sp_{next(_savepoint_ids)}"
    db.execute(f"SAVEPOINT {name}")
    try:
        yield db
    except BaseException:
        db.execute(f"ROLLBACK TO SAVEPOINT {name}")
        db.execute(f"RELEASE SAVEPOINT {name}")
        raise
    else:
        db.execute(f"RELEASE SAVEPOINT {name}")


NEXT_EVENT_SQL = (
    "SELECT id FROM events WHERE date >= date('now', '-1 day') "
    "ORDER BY date ASC LIMIT 1"
)


# ---------------------------------------------------------------------------
# Run statistics
# ---------------------------------------------------------------------------


def sqlite_utc_now():
    """Current UTC time in SQLite's datetime('now') format (no zone suffix)."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


RUN_STATUSES = ("success", "partial", "failed", "skipped")
RUN_ORIGINS = ("script", "refresh", "schedule", "demo")
# Prefix of the machine-readable line finish() prints last on stdout. The
# refresh route (src/app/api/refresh/route.ts) reads it to report each step's
# run status; see src/lib/freshness.ts parseRunResult().
RUN_RESULT_PREFIX = "UFC_RUN_RESULT "
MESSAGE_MAX_CHARS = 500
# Seconds record_run waits for a locked database before giving up.
RECORD_TIMEOUT = 5.0


@dataclass
class RunStats:
    """Per-scraper counters, logged as a one-line summary at the end of a run.

    `skip_reason` marks a run that deliberately did nothing (for example
    analyze.py without an API key); with nothing done its status is
    'skipped' and the exit code stays 0.
    """

    name: str
    inserted: int = 0
    updated: int = 0
    unchanged: int = 0
    skipped: int = 0
    failed: int = 0
    fatal: bool = False
    notes: list = field(default_factory=list)
    started_at: str = field(default_factory=sqlite_utc_now)
    skip_reason: str = None

    def record(self, outcome):
        """Count an outcome: inserted, updated, unchanged, skipped or failed."""
        setattr(self, outcome, getattr(self, outcome) + 1)

    @property
    def succeeded(self):
        return self.inserted + self.updated + self.unchanged + self.skipped

    @property
    def total_failure(self):
        """True when the run achieved nothing: a fatal error, or items were
        attempted and every one of them failed."""
        return self.fatal or (self.failed > 0 and self.succeeded == 0)

    @property
    def status(self):
        """Run status as stored in scraper_runs.status.

        failed: fatal error or every attempted item failed;
        partial: some items failed;
        skipped: skip_reason set and nothing was inserted, updated or unchanged;
        success: everything else.
        """
        if self.total_failure:
            return "failed"
        if self.failed:
            return "partial"
        if self.skip_reason and not (self.inserted or self.updated or self.unchanged):
            return "skipped"
        return "success"

    @property
    def message(self):
        """Short text for scraper_runs.message: the skip reason, else the notes."""
        text = self.skip_reason if self.status == "skipped" else "; ".join(self.notes)
        text = (text or "").strip()
        if len(text) > MESSAGE_MAX_CHARS:
            text = text[: MESSAGE_MAX_CHARS - 3] + "..."
        return text or None

    def summary(self):
        return (
            f"{self.name} summary: inserted={self.inserted} updated={self.updated} "
            f"unchanged={self.unchanged} skipped={self.skipped} failed={self.failed}"
            + (" FATAL" if self.fatal else "")
            + (f" SKIPPED ({self.skip_reason})" if self.status == "skipped" else "")
        )

    def finish(self, logger):
        """Log the summary, record the run and return the process exit code.

        Recording (record_run) is best-effort and never changes the exit
        code. The last stdout line is the machine-readable run result.
        """
        for note in self.notes:
            logger.info(note)
        code = 1 if self.total_failure else 0
        if code:
            logger.error(self.summary())
        else:
            logger.info(self.summary())
        recorded = record_run(self, logger=logger)
        print_run_result(self, code, recorded)
        return code


def recording_enabled():
    """False when UFC_RECORD_RUNS is 0/false/no/off (the pytest default)."""
    value = os.environ.get("UFC_RECORD_RUNS", "1").strip().lower()
    return value not in ("0", "false", "no", "off")


def run_origin():
    """UFC_RUN_ORIGIN when it is a known origin, else 'script'."""
    origin = os.environ.get("UFC_RUN_ORIGIN", "script").strip().lower()
    return origin if origin in RUN_ORIGINS else "script"


def record_run(stats, origin=None, path=None, logger=None):
    """Insert one scraper_runs row for a finished run. Best-effort.

    Uses its own short-lived connection, so a scraper's own connection
    (possibly already closed) is never involved. Any error (missing table,
    read-only or locked database) is logged and swallowed. Returns the new
    row id, or None when nothing was recorded.
    """
    logger = logger or logging.getLogger("scraper.common")
    if not recording_enabled():
        return None
    conn = None
    try:
        conn = sqlite3.connect(
            path or config.DB_PATH, timeout=RECORD_TIMEOUT, isolation_level=None
        )
        cur = conn.execute(
            """INSERT INTO scraper_runs (scraper, origin, status, started_at, finished_at,
                   inserted, updated, unchanged, skipped, failed, message)
               VALUES (?, ?, ?, ?, datetime('now'), ?, ?, ?, ?, ?, ?)""",
            (stats.name, origin or run_origin(), stats.status, stats.started_at,
             stats.inserted, stats.updated, stats.unchanged, stats.skipped, stats.failed,
             stats.message),
        )
        return cur.lastrowid
    except Exception as e:  # noqa: BLE001 - recording must never break a run
        logger.warning("could not record %s run in scraper_runs: %s", stats.name, e)
        return None
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:  # noqa: BLE001
                pass


def print_run_result(stats, exit_code, recorded):
    """Print the UFC_RUN_RESULT line (one JSON object) to stdout."""
    payload = {
        "scraper": stats.name,
        "status": stats.status,
        "exit_code": exit_code,
        "skip_reason": stats.skip_reason if stats.status == "skipped" else None,
        "message": stats.message,
        "recorded": recorded is not None,
        # Lets the refresh route write the row itself when recorded is false.
        "counts": {
            "inserted": stats.inserted,
            "updated": stats.updated,
            "unchanged": stats.unchanged,
            "skipped": stats.skipped,
            "failed": stats.failed,
        },
    }
    try:
        sys.stdout.flush()
        print(RUN_RESULT_PREFIX + json.dumps(payload), flush=True)
    except Exception:  # noqa: BLE001 - a closed stdout must not change the exit code
        pass
