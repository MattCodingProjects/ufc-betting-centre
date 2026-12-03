"""Migration runner tests (scraper/migrate.py) and the TS parity check.

The parity tests run src/lib/migrate.ts through `node` (Node 22.18+ strips
TypeScript types natively) with the repo's better-sqlite3, and compare the
resulting schema and data with the Python runner. They are skipped when
node or node_modules/better-sqlite3 is missing.
"""

import json
import os
import shutil
import sqlite3
import subprocess
import threading
import time
from pathlib import Path

import pytest

import config
import migrate
from common import get_db

REPO = Path(__file__).resolve().parents[2]
SCHEMA = REPO / "database" / "schema.sql"
MIGRATIONS = REPO / "database" / "migrations"
ALL_IDS = [p.stem for p in sorted(MIGRATIONS.glob("*.sql"))]
# Fixed row timestamps for baseline data. The schema's created_at/updated_at
# default to datetime('now') (whole seconds), so two baselines built either
# side of a second boundary would differ and fail a parity comparison.
BASELINE_TS = "2030-01-01 00:00:00"


def connect(path):
    conn = sqlite3.connect(str(path), timeout=10, isolation_level=None)
    conn.execute("PRAGMA busy_timeout=10000")
    return conn


def make_baseline(path, *, with_data=True, source_url=False):
    """A database as it looked before migrations existed (no schema_migrations)."""
    conn = connect(path)
    conn.executescript(SCHEMA.read_text(encoding="utf-8"))
    conn.execute("DROP TABLE schema_migrations")
    if source_url:  # what the old common.ensure_columns added
        conn.execute("ALTER TABLE events ADD COLUMN source_url TEXT")
    if with_data:
        ts = (BASELINE_TS, BASELINE_TS)
        conn.execute(
            "INSERT INTO events (name, date, created_at, updated_at) "
            "VALUES ('UFC 1', '2030-01-01', ?, ?)", ts)
        conn.execute(
            "INSERT INTO fighters (name, created_at, updated_at) VALUES ('A', ?, ?), ('B', ?, ?)",
            ts + ts)
        conn.execute(
            "INSERT INTO fights (event_id, fighter_a_id, fighter_b_id, bout_order, winner_id, "
            "created_at, updated_at) VALUES (1, 1, 2, 1, 2, ?, ?)", ts)
        conn.execute(
            "INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id, "
            "confidence, created_at) VALUES (1, 'ai', 'claude', 2, 0.7, ?)", (BASELINE_TS,))
    conn.close()


def run_python(path, migrations_dir=MIGRATIONS):
    conn = connect(path)
    try:
        conn.executescript(SCHEMA.read_text(encoding="utf-8"))
        return migrate.apply_migrations(conn, str(migrations_dir))
    finally:
        conn.close()


def applied_ids(path):
    conn = connect(path)
    try:
        return [r[0] for r in conn.execute("SELECT id FROM schema_migrations ORDER BY id")]
    finally:
        conn.close()


def columns(conn, table):
    return [r[1] for r in conn.execute(f"PRAGMA table_info({table})")]


def snapshot(path):
    """Schema objects plus every row of every table (for parity checks)."""
    conn = connect(path)
    try:
        schema = conn.execute(
            "SELECT type, name, tbl_name, sql FROM sqlite_master "
            "WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
        ).fetchall()
        data = {}
        for (name,) in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' "
            "AND name NOT LIKE 'sqlite_%' ORDER BY name"
        ):
            cols = "id" if name == "schema_migrations" else "*"
            data[name] = conn.execute(f'SELECT {cols} FROM "{name}" ORDER BY 1').fetchall()
        return schema, data
    finally:
        conn.close()


def backups(path):
    d = Path(path).parent / "backups"
    return sorted(p.name for p in d.glob("*.db")) if d.exists() else []


# ---------------------------------------------------------------------------
# Python runner
# ---------------------------------------------------------------------------


def test_migrations_path_resolves_inside_the_repo():
    assert Path(migrate.MIGRATIONS_DIR) == MIGRATIONS
    assert ALL_IDS[:5] == [
        "0001_events_source_url", "0002_scraper_runs", "0003_odds", "0004_fight_results",
        "0005_bets",
    ]


def test_fresh_database_applies_everything_without_backup(tmp_path):
    path = tmp_path / "fresh.db"
    assert run_python(path) == ALL_IDS
    assert applied_ids(path) == ALL_IDS
    conn = connect(path)
    assert "source_url" in columns(conn, "events")
    assert "odds_decimal" in columns(conn, "predictions")
    for col in ("result_method", "result_round", "result_time", "result_detail"):
        assert col in columns(conn, "fights")
    assert columns(conn, "scraper_runs")[:3] == ["id", "scraper", "origin"]
    assert "selection" in columns(conn, "odds_snapshots")
    indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='index'")}
    assert {"idx_scraper_runs_scraper", "idx_odds_fight_sel", "idx_predictions_source",
            "idx_events_date"} <= indexes
    conn.close()
    assert backups(path) == []


def test_bets_tables_and_constraints(tmp_path):
    path = tmp_path / "bets.db"
    run_python(path)
    conn = connect(path)
    conn.execute("PRAGMA foreign_keys = ON")
    assert columns(conn, "bets") == [
        "id", "placed_at", "kind", "stake", "odds_decimal", "model_probability", "status",
        "settled_at", "payout", "note", "book",
    ]
    assert columns(conn, "bet_legs") == [
        "id", "bet_id", "fight_id", "market", "selection", "label", "odds_decimal", "status",
    ]
    indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='index'")}
    assert {"idx_bets_status", "idx_bets_placed", "idx_bet_legs_bet", "idx_bet_legs_fight"} <= indexes

    conn.execute("INSERT INTO events (name, date) VALUES ('E', '2030-01-01')")
    conn.execute("INSERT INTO fighters (name) VALUES ('A'), ('B')")
    conn.execute("INSERT INTO fights (event_id, fighter_a_id, fighter_b_id) VALUES (1, 1, 2)")
    bet = conn.execute("INSERT INTO bets (kind, stake, odds_decimal) VALUES ('single', 10, 2)").lastrowid
    row = conn.execute("SELECT status, placed_at, payout FROM bets WHERE id = ?", (bet,)).fetchone()
    assert row[0] == "open" and row[1] and row[2] is None
    conn.execute(
        "INSERT INTO bet_legs (bet_id, fight_id, market, selection, label, odds_decimal) "
        "VALUES (?, 1, 'moneyline', 'ml:1', 'A', 2)", (bet,))
    assert conn.execute("SELECT status FROM bet_legs").fetchone()[0] == "open"

    bad = [
        "INSERT INTO bets (kind, stake, odds_decimal) VALUES ('teaser', 10, 2)",
        "INSERT INTO bets (kind, stake, odds_decimal) VALUES ('single', 0, 2)",
        "INSERT INTO bets (kind, stake, odds_decimal) VALUES ('single', 10, 1)",
        "INSERT INTO bets (kind, stake, odds_decimal, status) VALUES ('single', 10, 2, 'manual')",
        "INSERT INTO bets (kind, stake, odds_decimal, model_probability) VALUES ('single', 10, 2, 1)",
        "INSERT INTO bets (kind, stake, odds_decimal, payout) VALUES ('single', 10, 2, -1)",
        "INSERT INTO bet_legs (bet_id, fight_id, market, selection, label, odds_decimal) "
        "VALUES (1, 1, 'props', 'x', 'x', 2)",
        "INSERT INTO bet_legs (bet_id, fight_id, market, selection, label, odds_decimal) "
        "VALUES (1, 1, 'other', 'x', 'x', 1.001)",
        "INSERT INTO bet_legs (bet_id, fight_id, market, selection, label, odds_decimal) "
        "VALUES (1, 1, 'other', 'x', 'x', 1002)",
        "INSERT INTO bet_legs (bet_id, fight_id, market, selection, label, odds_decimal, status) "
        "VALUES (1, 1, 'other', 'x', 'x', 2, 'pending')",
        "INSERT INTO bet_legs (bet_id, fight_id, market, selection, label, odds_decimal) "
        "VALUES (1, 99, 'other', 'x', 'x', 2)",
    ]
    for stmt in bad:
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(stmt)
    # A fight with ledger legs cannot be deleted from under them.
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("DELETE FROM fights WHERE id = 1")
    conn.close()


def test_second_run_is_a_no_op(tmp_path):
    path = tmp_path / "x.db"
    run_python(path)
    before = snapshot(path)
    conn = connect(path)
    conn.execute("INSERT INTO events (name, date) VALUES ('E', '2030-01-01')")
    conn.close()
    assert run_python(path) == []
    assert backups(path) == []  # nothing pending, so no backup even with data
    assert snapshot(path)[0] == before[0]


def test_database_with_source_url_from_ensure_columns_records_0001(tmp_path):
    path = tmp_path / "old.db"
    make_baseline(path, source_url=True)
    conn = connect(path)
    conn.execute("UPDATE events SET source_url = 'https://www.ufc.com/event/ufc-1'")
    conn.close()
    assert run_python(path) == ALL_IDS
    conn = connect(path)
    assert columns(conn, "events").count("source_url") == 1
    assert conn.execute("SELECT source_url FROM events").fetchone()[0] == (
        "https://www.ufc.com/event/ufc-1"
    )
    conn.close()


def test_baseline_database_upgrades_with_data_preserved_and_backup(tmp_path):
    path = tmp_path / "ufc.db"
    make_baseline(path)
    _, data_before = snapshot(path)
    assert run_python(path) == ALL_IDS

    conn = connect(path)
    assert conn.execute("SELECT name, date FROM events").fetchall() == [("UFC 1", "2030-01-01")]
    assert conn.execute(
        "SELECT winner_id, result_method, result_round FROM fights"
    ).fetchall() == [(2, None, None)]
    assert conn.execute("SELECT confidence, odds_decimal FROM predictions").fetchall() == [
        (0.7, None)
    ]
    conn.close()

    names = backups(path)
    assert len(names) == 1
    assert names[0].startswith("ufc-") and names[0].endswith(f"-pre-{ALL_IDS[0]}.db")
    # The backup is the database as it was before migrating.
    _, backup_data = snapshot(tmp_path / "backups" / names[0])
    assert backup_data.pop("schema_migrations") == []  # created by schema.sql, still empty
    assert backup_data == data_before
    bconn = connect(tmp_path / "backups" / names[0])
    assert "source_url" not in columns(bconn, "events")
    bconn.close()


def test_get_db_applies_migrations(tmp_path):
    path = tmp_path / "g.db"
    db = get_db(str(path))
    assert [r[0] for r in db.execute("SELECT id FROM schema_migrations ORDER BY id")] == ALL_IDS
    db.close()


def test_in_memory_database_migrates_without_backup():
    conn = sqlite3.connect(":memory:", isolation_level=None)
    conn.executescript(SCHEMA.read_text(encoding="utf-8"))
    conn.execute("INSERT INTO events (name, date) VALUES ('E', '2030-01-01')")
    assert migrate.apply_migrations(conn) == ALL_IDS
    conn.close()


def test_legacy_isolation_connection_works(tmp_path):
    """seed_demo.connect() uses sqlite3's default (legacy) isolation level."""
    path = tmp_path / "legacy.db"
    make_baseline(path)
    conn = sqlite3.connect(str(path))
    conn.executescript(SCHEMA.read_text(encoding="utf-8"))
    assert migrate.apply_migrations(conn) == ALL_IDS
    assert not conn.in_transaction
    conn.close()
    assert applied_ids(path) == ALL_IDS


def broken_dir(tmp_path):
    d = tmp_path / "migrations"
    shutil.copytree(MIGRATIONS, d)
    (d / "9999_broken.sql").write_text(
        "CREATE TABLE IF NOT EXISTS half_done (id INTEGER);\n"
        "ALTER TABLE events ADD COLUMN broken_col TEXT;\n"
        "THIS IS NOT SQL;\n",
        encoding="utf-8",
    )
    return d


def test_broken_migration_rolls_back_everything_from_that_run(tmp_path):
    path = tmp_path / "b.db"
    run_python(path, migrations_dir=tmp_path / "none")  # schema only
    with pytest.raises(sqlite3.OperationalError):
        run_python(path, migrations_dir=broken_dir(tmp_path))
    assert applied_ids(path) == []
    conn = connect(path)
    assert "source_url" not in columns(conn, "events")
    assert "broken_col" not in columns(conn, "events")
    assert conn.execute("SELECT name FROM sqlite_master WHERE name='half_done'").fetchone() is None
    assert not conn.in_transaction
    conn.close()


def test_broken_migration_keeps_earlier_applied_ones(tmp_path):
    path = tmp_path / "b2.db"
    run_python(path)
    with pytest.raises(sqlite3.OperationalError):
        run_python(path, migrations_dir=broken_dir(tmp_path))
    assert applied_ids(path) == ALL_IDS
    conn = connect(path)
    assert "broken_col" not in columns(conn, "events")
    conn.close()


def test_backups_are_pruned_to_the_newest_five(tmp_path):
    path = tmp_path / "ufc.db"
    make_baseline(path)
    d = tmp_path / "backups"
    d.mkdir()
    old = [f"ufc-2026010{i}T000000000Z-pre-0001_x.db" for i in range(1, 8)]
    for name in old:
        (d / name).write_bytes(b"")
    (d / "unrelated.db").write_bytes(b"")
    run_python(path)
    names = backups(path)
    assert "unrelated.db" in names
    kept = [n for n in names if n != "unrelated.db"]
    assert len(kept) == migrate.BACKUP_KEEP
    assert old[-4:] == kept[:4]  # oldest pruned, the new backup sorts last


def test_backup_name_is_claimed_atomically(tmp_path, monkeypatch):
    path = tmp_path / "ufc.db"
    make_baseline(path)
    # Two runners in the same millisecond.
    monkeypatch.setattr(migrate, "_utc_stamp", lambda: "20261202T153000123Z")
    conn = connect(path)
    try:
        first = migrate.backup_database(conn, "0001_x")
        # The second runner checked for the name before the first wrote it.
        real_exists = os.path.exists
        monkeypatch.setattr(
            os.path, "exists",
            lambda p: False if f"{os.sep}backups{os.sep}" in str(p) else real_exists(p),
        )
        second = migrate.backup_database(conn, "0001_x")
    finally:
        conn.close()
    assert os.path.basename(first) == "ufc-20261202T153000123Z-pre-0001_x.db"
    assert os.path.basename(second) == "ufc-20261202T153000123Z-pre-0001_x-2.db"
    for f in (first, second):
        copy = sqlite3.connect(f)
        try:
            assert copy.execute("SELECT COUNT(*) FROM events").fetchone()[0] > 0
        finally:
            copy.close()


def test_prune_orders_by_timestamp_then_suffix(tmp_path):
    names = [
        "ufc-20260101T000000000Z-pre-0001_x.db",
        "ufc-20260102T000000000Z-pre-0001_x.db",
        "ufc-20260102T000000000Z-pre-0001_x-2.db",
        "ufc-20260102T000000000Z-pre-0001_x-10.db",
        "unrelated.db",
    ]
    for n in names:
        (tmp_path / n).write_bytes(b"")
    migrate.prune_backups(str(tmp_path), "ufc", keep=2)
    assert sorted(os.listdir(tmp_path)) == [
        "ufc-20260102T000000000Z-pre-0001_x-10.db",
        "ufc-20260102T000000000Z-pre-0001_x-2.db",
        "unrelated.db",
    ]


def test_concurrent_runners_apply_each_migration_once(tmp_path):
    path = tmp_path / "c.db"
    make_baseline(path)
    results, errors = [], []

    def worker():
        try:
            results.append(run_python(path))
        except Exception as e:  # pragma: no cover - reported below
            errors.append(e)

    threads = [threading.Thread(target=worker) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert errors == []
    assert sorted(i for r in results for i in r) == ALL_IDS
    assert applied_ids(path) == ALL_IDS


def test_split_statements():
    sql = (
        "-- header comment; with a semicolon\n"
        "CREATE TABLE t (a TEXT DEFAULT 'x;y', b TEXT); -- trailing; comment\n"
        "/* block; */ INSERT INTO t (a) VALUES ('it''s; fine');\n"
        "\n-- only a comment at the end\n"
    )
    assert migrate.split_statements(sql) == [
        "CREATE TABLE t (a TEXT DEFAULT 'x;y', b TEXT);",
        "INSERT INTO t (a) VALUES ('it''s; fine');",
    ]
    with pytest.raises(ValueError):
        migrate.split_statements("CREATE TABLE t (a TEXT);\nALTER TABLE t ADD b TEXT\n")


def test_split_statements_rejects_unterminated_block_comment(tmp_path):
    sql = "CREATE TABLE t (a TEXT);\n/* forgot to close\nALTER TABLE t ADD b TEXT;\n"
    with pytest.raises(ValueError, match="unterminated block comment"):
        migrate.split_statements(sql)
    # The runner refuses the file instead of applying only the part before it.
    d = tmp_path / "migs"
    d.mkdir()
    (d / "0001_x.sql").write_text(sql, encoding="utf-8")
    path = tmp_path / "u.db"
    conn = connect(path)
    try:
        with pytest.raises(ValueError, match="unterminated block comment"):
            migrate.apply_migrations(conn, str(d))
        assert conn.execute("SELECT name FROM sqlite_master WHERE name = 't'").fetchone() is None
        assert [r[0] for r in conn.execute("SELECT id FROM schema_migrations")] == []
    finally:
        conn.close()


def test_add_column_regex_variants():
    m = migrate._ADD_COLUMN_RE
    assert m.match("ALTER TABLE fights ADD COLUMN result_round INTEGER;").groups() == (
        "fights", "result_round")
    assert m.match('alter table "events" add "source_url" TEXT;').groups() == (
        "events", "source_url")
    assert m.match("CREATE TABLE x (a);") is None


# ---------------------------------------------------------------------------
# Parity with src/lib/migrate.ts
# ---------------------------------------------------------------------------

NODE = shutil.which("node")
HAS_SQLITE_BINDING = (REPO / "node_modules" / "better-sqlite3").is_dir()

NODE_HARNESS = r"""
import { createRequire } from "module";
import fs from "fs";
import { pathToFileURL } from "url";
const [repo, mode, ...args] = process.argv.slice(1);
const require = createRequire(repo + "/package.json");
const m = await import(pathToFileURL(repo + "/src/lib/migrate.ts").href);
if (mode === "split") {
  console.log(JSON.stringify(args.map((f) => m.splitStatements(fs.readFileSync(f, "utf-8")))));
} else {
  const Database = require("better-sqlite3");
  const [dbFile, dir] = args;
  const db = new Database(dbFile, { timeout: 10000 });
  db.exec(fs.readFileSync(repo + "/database/schema.sql", "utf-8"));
  try {
    console.log(JSON.stringify({ applied: m.runMigrations(db, dir) }));
  } catch (e) {
    console.log(JSON.stringify({ error: String(e && e.message), inTransaction: db.inTransaction }));
  }
  db.close();
}
"""

needs_node = pytest.mark.skipif(
    not (NODE and HAS_SQLITE_BINDING), reason="node or node_modules/better-sqlite3 missing"
)


def run_node(mode, *args):
    out = subprocess.run(
        [NODE, "--no-warnings", "--experimental-strip-types", "--input-type=module",
         "-e", NODE_HARNESS, str(REPO), mode, *map(str, args)],
        capture_output=True, text=True, timeout=60, check=True,
    )
    return json.loads(out.stdout.strip().splitlines()[-1])


@needs_node
def test_parity_statement_splitting(tmp_path):
    tricky = tmp_path / "tricky.sql"
    tricky.write_text(
        "-- c; c\nCREATE TABLE t (a TEXT DEFAULT 'x;y', \"b;c\" TEXT); -- t; t\n"
        "/* b; */ INSERT INTO t (a) VALUES ('it''s; fine');\n-- end\n",
        encoding="utf-8",
    )
    files = sorted(MIGRATIONS.glob("*.sql")) + [tricky]
    expected = [migrate.split_statements(f.read_text(encoding="utf-8")) for f in files]
    assert run_node("split", *files) == expected


def test_baselines_do_not_depend_on_the_clock(tmp_path):
    """The parity test builds one baseline per runner; they must be identical
    even when built in different seconds (the cause of a flaky parity run)."""
    a, b = tmp_path / "a.db", tmp_path / "b.db"
    make_baseline(a, source_url=True)
    second = int(time.time())
    while int(time.time()) == second:  # cross a second boundary (under 1 s)
        time.sleep(0.01)
    make_baseline(b, source_url=True)
    assert snapshot(a) == snapshot(b)


@needs_node
@pytest.mark.parametrize("kind", ["fresh", "baseline", "ensure_columns"])
def test_parity_ts_and_python_runners_produce_the_same_database(tmp_path, kind):
    py, ts = tmp_path / "py" / "ufc.db", tmp_path / "ts" / "ufc.db"
    for p in (py, ts):
        p.parent.mkdir()
        if kind != "fresh":
            make_baseline(p, source_url=(kind == "ensure_columns"))
    assert run_python(py) == ALL_IDS
    assert run_node("migrate", ts, MIGRATIONS) == {"applied": ALL_IDS}
    assert snapshot(ts) == snapshot(py)
    assert len(backups(ts)) == len(backups(py)) == (0 if kind == "fresh" else 1)
    # Second run is a no-op on both.
    assert run_node("migrate", ts, MIGRATIONS) == {"applied": []}
    assert run_python(py) == []


@needs_node
def test_parity_broken_migration_rolls_back_in_ts(tmp_path):
    path = tmp_path / "b.db"
    result = run_node("migrate", path, broken_dir(tmp_path))
    assert "error" in result and result["inTransaction"] is False
    assert applied_ids(path) == []
    conn = connect(path)
    assert "source_url" not in columns(conn, "events")
    conn.close()


@needs_node
def test_parity_unterminated_block_comment_is_an_error_in_ts(tmp_path):
    d = tmp_path / "migs"
    d.mkdir()
    (d / "0001_x.sql").write_text(
        "CREATE TABLE t (a TEXT);\n/* forgot to close\nALTER TABLE t ADD b TEXT;\n",
        encoding="utf-8",
    )
    path = tmp_path / "u.db"
    result = run_node("migrate", path, d)
    assert result == {"error": "unterminated block comment", "inTransaction": False}
    assert applied_ids(path) == []


def test_config_paths_point_at_the_repo_database_dir():
    assert Path(config.SCHEMA_PATH).resolve() == SCHEMA
    assert os.path.isdir(migrate.MIGRATIONS_DIR)
