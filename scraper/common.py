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
