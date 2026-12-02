"""Shared helpers for the scrapers: logging, database access, run statistics."""

import itertools
import logging
import os
import sqlite3
import sys
import unicodedata
from contextlib import contextmanager
from dataclasses import dataclass, field

import config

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
    transaction. The schema uses CREATE ... IF NOT EXISTS so applying it on
    every connect is idempotent and lets a fresh checkout run any scraper.
    """
    conn = sqlite3.connect(path or config.DB_PATH, timeout=10, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=10000")
    if apply_schema:
        with open(config.SCHEMA_PATH, encoding="utf-8") as f:
            conn.executescript(f.read())
        ensure_columns(conn)
    return conn


# Nullable columns the scrapers add to existing tables. They are not in
# schema.sql because that file is also run on every start by src/lib/db.ts,
# and ALTER TABLE ADD COLUMN is not idempotent. The dashboard reads these
# tables with SELECT *, so an extra nullable column is harmless there.
#   events.source_url: the UFC.com event page URL, a stable key when UFC
#   renames a Fight Night after its main event changes (scrape_events.py).
EXTRA_COLUMNS = (("events", "source_url", "TEXT"),)


def ensure_columns(conn):
    """Add EXTRA_COLUMNS that are missing (idempotent, guarded by table_info)."""
    for table, column, decl in EXTRA_COLUMNS:
        have = {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}
        if column not in have:
            try:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")
            except sqlite3.OperationalError as e:
                # Another process added it between the check and the ALTER.
                if "duplicate column" not in str(e).lower():
                    raise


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


@dataclass
class RunStats:
    """Per-scraper counters, logged as a one-line summary at the end of a run."""

    name: str
    inserted: int = 0
    updated: int = 0
    unchanged: int = 0
    skipped: int = 0
    failed: int = 0
    fatal: bool = False
    notes: list = field(default_factory=list)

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

    def summary(self):
        return (
            f"{self.name} summary: inserted={self.inserted} updated={self.updated} "
            f"unchanged={self.unchanged} skipped={self.skipped} failed={self.failed}"
            + (" FATAL" if self.fatal else "")
        )

    def finish(self, logger):
        """Log the summary and return the process exit code."""
        for note in self.notes:
            logger.info(note)
        if self.total_failure:
            logger.error(self.summary())
            return 1
        logger.info(self.summary())
        return 0
