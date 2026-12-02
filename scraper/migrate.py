"""Schema migration runner (stdlib only).

database/schema.sql is the frozen baseline. Schema changes live in
database/migrations/NNNN_slug.sql and are applied once, in file name order,
and recorded in schema_migrations. src/lib/migrate.ts implements the same
algorithm for the Next.js server; keep the two in step.

Algorithm:
  1. List the migration files, sorted by name. The id is the file name
     without ".sql" (e.g. "0001_events_source_url").
  2. If any are pending and the database already holds rows, back it up with
     VACUUM INTO <db dir>/backups/<db stem>-<utc ts>-pre-<id>.db. VACUUM INTO
     cannot run inside a transaction, so this happens before step 3. Only the
     newest BACKUP_KEEP backups are kept.
  3. BEGIN IMMEDIATE (serialises the Next server and a scraper starting
     together), then re-read the applied ids under the lock.
  4. Apply each pending file statement by statement. ALTER TABLE t ADD COLUMN
     c is skipped when t already has c (databases that got the column from
     the old common.ensure_columns, or a concurrent runner).
  5. Record each id in schema_migrations and COMMIT. On error ROLLBACK and
     re-raise: nothing of the failed run is kept.

Migration files hold plain statements, each ending in ";" at the end of a
line. No triggers and no BEGIN ... END blocks (the splitter cuts at every
";" outside quotes and comments).

Run directly to migrate a database: python3 scraper/migrate.py [db_path]
"""

import logging
import os
import re
import sqlite3
import sys
from datetime import datetime, timezone

MIGRATIONS_DIR = os.path.normpath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "database", "migrations")
)
BACKUP_KEEP = 5

log = logging.getLogger("migrate")

_ADD_COLUMN_RE = re.compile(
    r'^ALTER\s+TABLE\s+["`\[]?(\w+)["`\]]?\s+ADD\s+(?:COLUMN\s+)?["`\[]?(\w+)',
    re.IGNORECASE,
)


def list_migrations(migrations_dir=MIGRATIONS_DIR):
    """[(id, path)] for every *.sql file, sorted by file name."""
    if not os.path.isdir(migrations_dir):
        return []
    names = sorted(n for n in os.listdir(migrations_dir) if n.endswith(".sql"))
    return [(n[: -len(".sql")], os.path.join(migrations_dir, n)) for n in names]


def split_statements(sql):
    """Split a migration file into statements on ";" outside quotes and comments.

    Returns the statements with comments removed and whitespace trimmed
    (character for character the same as splitStatements in
    src/lib/migrate.ts); comment-only text is dropped. Each statement must
    also pass sqlite3.complete_statement; trailing text without ";" and an
    unterminated block comment are errors.
    """
    statements = []
    buf = []
    quote = None
    i, n = 0, len(sql)

    def flush():
        stmt = "".join(buf).strip()
        buf.clear()
        if stmt.rstrip(";").strip():
            if not sqlite3.complete_statement(stmt):
                raise ValueError(f"not a complete SQL statement: {stmt[:80]!r}")
            statements.append(stmt)

    while i < n:
        c = sql[i]
        if quote:
            buf.append(c)
            if c == quote:
                quote = None
            i += 1
        elif c in ("'", '"', "`"):
            quote = c
            buf.append(c)
            i += 1
        elif sql.startswith("--", i):
            j = sql.find("\n", i)
            i = n if j == -1 else j
        elif sql.startswith("/*", i):
            j = sql.find("*/", i + 2)
            # Without this check the rest of the file would silently vanish.
            if j == -1:
                raise ValueError("unterminated block comment")
            i = j + 2
            buf.append(" ")
        elif c == ";":
            buf.append(c)
            i += 1
            flush()
        else:
            buf.append(c)
            i += 1
    rest = "".join(buf).strip()
    if rest:
        raise ValueError(f"incomplete SQL statement (missing ';'?): {rest[:80]!r}")
    return statements


def _applied_ids(conn):
    return {r[0] for r in conn.execute("SELECT id FROM schema_migrations")}


def _has_data(conn):
    tables = [
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' "
            "AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'"
        )
    ]
    for t in tables:
        if conn.execute(f'SELECT 1 FROM "{t}" LIMIT 1').fetchone():
            return True
    return False


def _db_file(conn):
    """Absolute path of the main database file, or None for in-memory/temp."""
    for row in conn.execute("PRAGMA database_list"):
        if row[1] == "main":
            return row[2] or None
    return None


def _utc_stamp():
    now = datetime.now(timezone.utc)
    return now.strftime("%Y%m%dT%H%M%S") + f"{now.microsecond // 1000:03d}Z"


def _claim_backup_name(backup_dir, base):
    """Create an empty <base>.db (or <base>-2.db, -3, ...) and return its path.

    O_CREAT | O_EXCL makes the claim atomic: two runners started in the same
    millisecond never get the same name (an exists() check followed by
    VACUUM INTO could hand both the same one).
    """
    target = os.path.join(backup_dir, base + ".db")
    n = 2
    while True:
        try:
            fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644)
        except FileExistsError:
            target = os.path.join(backup_dir, f"{base}-{n}.db")
            n += 1
            continue
        os.close(fd)
        return target


def backup_database(conn, first_pending_id, keep=BACKUP_KEEP):
    """VACUUM INTO <db dir>/backups/; returns the backup path or None."""
    db_file = _db_file(conn)
    if not db_file:
        return None
    backup_dir = os.path.join(os.path.dirname(db_file), "backups")
    os.makedirs(backup_dir, exist_ok=True)
    stem = os.path.splitext(os.path.basename(db_file))[0]
    base = f"{stem}-{_utc_stamp()}-pre-{first_pending_id}"
    target = _claim_backup_name(backup_dir, base)
    try:
        # VACUUM INTO accepts an existing empty file as its target.
        conn.execute("VACUUM INTO ?", (target,))
    except BaseException:
        try:
            os.remove(target)
        except OSError:
            pass
        raise
    prune_backups(backup_dir, stem, keep)
    return target


def prune_backups(backup_dir, stem, keep=BACKUP_KEEP):
    """Delete all but the newest `keep` <stem>-*-pre-*.db files.

    Newest means latest timestamp, then highest -N suffix (a same-millisecond
    "-2.db" is newer than its sibling but sorts before it by name).
    """
    pattern = re.compile(
        rf"^{re.escape(stem)}-(\d{{8}}T\d{{9}}Z)-pre-(.+?)(?:-(\d+))?\.db$"
    )
    found = []
    for name in os.listdir(backup_dir):
        m = pattern.match(name)
        if m:
            found.append(((m.group(1), int(m.group(3) or 1), name), name))
    found.sort()
    for _, name in found[: max(0, len(found) - keep)]:
        try:
            os.remove(os.path.join(backup_dir, name))
        except OSError:
            pass


def _column_exists(conn, table, column):
    cols = {r[1].lower() for r in conn.execute(f'PRAGMA table_info("{table}")')}
    return column.lower() in cols


def _apply_statement(conn, stmt):
    m = _ADD_COLUMN_RE.match(stmt)
    if m and _column_exists(conn, m.group(1), m.group(2)):
        log.info("column %s.%s already exists, skipping", m.group(1), m.group(2))
        return
    conn.execute(stmt)


def apply_migrations(conn, migrations_dir=MIGRATIONS_DIR):
    """Apply pending migrations; returns the list of ids applied by this call.

    The connection must not be inside a transaction. The schema_migrations
    table is created if missing, so this also works without schema.sql.
    """
    if conn.in_transaction:
        raise RuntimeError("apply_migrations needs a connection outside a transaction")
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_migrations ("
        "id TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))"
    )
    if conn.in_transaction:  # legacy isolation_level may have opened one
        conn.execute("COMMIT")
    migrations = list_migrations(migrations_dir)
    pending = [m for m in migrations if m[0] not in _applied_ids(conn)]
    if not pending:
        return []

    if _has_data(conn):
        path = backup_database(conn, pending[0][0])
        if path:
            log.info("backed up database to %s", path)

    applied = []
    conn.execute("BEGIN IMMEDIATE")
    try:
        done = _applied_ids(conn)
        for mig_id, path in migrations:
            if mig_id in done:
                continue
            with open(path, encoding="utf-8") as f:
                statements = split_statements(f.read())
            for stmt in statements:
                _apply_statement(conn, stmt)
            conn.execute("INSERT INTO schema_migrations (id) VALUES (?)", (mig_id,))
            applied.append(mig_id)
        conn.execute("COMMIT")
    except BaseException:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    for mig_id in applied:
        log.info("applied migration %s", mig_id)
    return applied


def main(argv):
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    if len(argv) > 1:
        db_path = argv[1]
        schema_path = os.path.join(os.path.dirname(MIGRATIONS_DIR), "schema.sql")
    else:
        import config

        db_path, schema_path = config.DB_PATH, config.SCHEMA_PATH
    conn = sqlite3.connect(db_path, timeout=10, isolation_level=None)
    try:
        conn.execute("PRAGMA busy_timeout=10000")
        with open(schema_path, encoding="utf-8") as f:
            conn.executescript(f.read())
        applied = apply_migrations(conn)
        print(f"applied {len(applied)} migration(s): {', '.join(applied) or 'none'}")
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
