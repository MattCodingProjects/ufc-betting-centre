"""RunStats status mapping and best-effort recording into scraper_runs."""

import asyncio
import json
import logging
import os
import sqlite3
import subprocess
import sys

import pytest

import analyze
import common
from common import RUN_RESULT_PREFIX, RunStats, get_db, record_run
from conftest import SCRAPER_DIR, add_event, add_fight

log = logging.getLogger("test.run_recording")


def make_stats(**counts):
    stats = RunStats("events")
    for key, value in counts.items():
        setattr(stats, key, value)
    return stats


def runs(path):
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in conn.execute("SELECT * FROM scraper_runs ORDER BY id")]
    finally:
        conn.close()


def result_line(text):
    lines = [l for l in text.splitlines() if l.startswith(RUN_RESULT_PREFIX)]
    assert lines, f"no {RUN_RESULT_PREFIX.strip()} line in output"
    return json.loads(lines[-1][len(RUN_RESULT_PREFIX):])


@pytest.fixture
def recording(db, db_path, monkeypatch):
    """A migrated temp database with recording switched on."""
    monkeypatch.setenv("UFC_RECORD_RUNS", "1")
    monkeypatch.delenv("UFC_RUN_ORIGIN", raising=False)
    return db_path


# --- status mapping ----------------------------------------------------------


@pytest.mark.parametrize(
    "counts, skip_reason, status, code",
    [
        ({}, None, "success", 0),
        ({"updated": 3, "unchanged": 4}, None, "success", 0),
        ({"skipped": 2}, None, "success", 0),
        ({"updated": 3, "failed": 1}, None, "partial", 0),
        ({"failed": 2}, None, "failed", 1),
        ({"updated": 5, "fatal": True}, None, "failed", 1),
        ({}, "ANTHROPIC_API_KEY not set", "skipped", 0),
        ({"skipped": 4}, "ANTHROPIC_API_KEY not set", "skipped", 0),
        ({"updated": 1}, "partly skipped", "success", 0),
        ({"failed": 1}, "ANTHROPIC_API_KEY not set", "failed", 1),
    ],
)
def test_status_mapping(counts, skip_reason, status, code):
    stats = make_stats(**counts)
    stats.skip_reason = skip_reason
    assert stats.status == status
    assert stats.status in common.RUN_STATUSES
    assert stats.finish(log) == code


def test_started_at_uses_sqlite_utc_format():
    stats = RunStats("events")
    # 'YYYY-MM-DD HH:MM:SS', like datetime('now').
    assert len(stats.started_at) == 19 and stats.started_at[10] == " "


def test_message_is_skip_reason_or_notes_and_capped():
    stats = RunStats("analyze", skip_reason="no key")
    assert stats.message == "no key"
    stats = RunStats("events", notes=["a", "b"])
    assert stats.message == "a; b"
    stats = RunStats("events", notes=["x" * 900])
    assert len(stats.message) == common.MESSAGE_MAX_CHARS
    assert RunStats("events").message is None


# --- env guard and origin --------------------------------------------------------


def test_conftest_disables_recording_by_default():
    assert os.environ["UFC_RECORD_RUNS"] == "0"
    assert not common.recording_enabled()


def test_disabled_recording_writes_nothing(db, db_path, capsys):
    assert make_stats(updated=2).finish(log) == 0
    assert runs(db_path) == []
    assert result_line(capsys.readouterr().out)["recorded"] is False


@pytest.mark.parametrize("value", ["0", "false", "No", "off"])
def test_record_runs_off_values(value, monkeypatch):
    monkeypatch.setenv("UFC_RECORD_RUNS", value)
    assert not common.recording_enabled()


def test_records_one_row_per_finish(recording, capsys):
    stats = make_stats(inserted=1, updated=2, unchanged=3, skipped=4, failed=1)
    stats.notes.append("1 card failed")
    assert stats.finish(log) == 0
    [row] = runs(recording)
    assert row["scraper"] == "events"
    assert row["origin"] == "script"
    assert row["status"] == "partial"
    assert (row["inserted"], row["updated"], row["unchanged"], row["skipped"], row["failed"]) == (
        1, 2, 3, 4, 1)
    assert row["message"] == "1 card failed"
    assert row["started_at"] == stats.started_at
    assert row["finished_at"] >= row["started_at"]
    out = result_line(capsys.readouterr().out)
    assert out == {"scraper": "events", "status": "partial", "exit_code": 0,
                   "skip_reason": None, "message": "1 card failed", "recorded": True,
                   "counts": {"inserted": 1, "updated": 2, "unchanged": 3, "skipped": 4,
                              "failed": 1}}


def test_origin_comes_from_env(recording, monkeypatch):
    monkeypatch.setenv("UFC_RUN_ORIGIN", "refresh")
    make_stats(updated=1).finish(log)
    monkeypatch.setenv("UFC_RUN_ORIGIN", "bogus")
    make_stats(updated=1).finish(log)
    assert [r["origin"] for r in runs(recording)] == ["refresh", "script"]


def test_failed_run_is_recorded_and_exit_code_kept(recording):
    assert make_stats(fatal=True).finish(log) == 1
    assert runs(recording)[0]["status"] == "failed"


# --- best effort ---------------------------------------------------------------


def test_read_only_database_is_tolerated(recording, monkeypatch, capsys, caplog):
    real_connect = sqlite3.connect

    def read_only(path, *args, **kwargs):
        return real_connect(f"file:{path}?mode=ro", *args, uri=True, **kwargs)

    monkeypatch.setattr(common.sqlite3, "connect", read_only)
    assert make_stats(updated=1).finish(log) == 0
    assert make_stats(failed=1).finish(log) == 1
    monkeypatch.undo()
    assert runs(recording) == []
    assert "could not record" in caplog.text
    assert result_line(capsys.readouterr().out)["recorded"] is False


def test_locked_database_is_tolerated(recording, monkeypatch):
    monkeypatch.setattr(common, "RECORD_TIMEOUT", 0.1)
    holder = sqlite3.connect(recording, isolation_level=None)
    holder.execute("BEGIN EXCLUSIVE")
    try:
        assert record_run(make_stats(updated=1)) is None
        assert make_stats(updated=1).finish(log) == 0
    finally:
        holder.execute("ROLLBACK")
        holder.close()
    assert runs(recording) == []
    assert record_run(make_stats(updated=1)) is not None


def test_missing_table_or_path_is_tolerated(tmp_path, monkeypatch):
    monkeypatch.setenv("UFC_RECORD_RUNS", "1")
    bare = tmp_path / "bare.db"
    sqlite3.connect(bare).close()
    assert record_run(make_stats(updated=1), path=str(bare)) is None
    assert record_run(make_stats(updated=1), path=str(tmp_path)) is None  # a directory


# --- analyze.py skip reasons ------------------------------------------------------


def test_analyze_without_key_is_skipped(recording, db, monkeypatch, capsys):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    stats = asyncio.run(analyze.generate_predictions(db=db))
    assert stats.skip_reason == analyze.SKIP_NO_API_KEY
    assert stats.status == "skipped"
    assert stats.finish(analyze.log) == 0
    [row] = runs(recording)
    assert (row["scraper"], row["status"], row["message"]) == (
        "analyze", "skipped", "ANTHROPIC_API_KEY not set")
    out = result_line(capsys.readouterr().out)
    assert out["skip_reason"] == "ANTHROPIC_API_KEY not set"


def test_analyze_with_no_fights_is_skipped(db):
    class NoCalls:
        beta = None

    stats = asyncio.run(analyze.generate_predictions(db=db, client=NoCalls()))
    assert stats.skip_reason == analyze.SKIP_NO_FIGHTS
    assert stats.status == "skipped"
    assert stats.finish(analyze.log) == 0


def test_analyze_with_fights_is_not_skipped(db):
    event_id = add_event(db, "UFC Test", days=5)
    add_fight(db, event_id, "Aldric Ashcombe", "Bram Blackwood", 1)

    class Failing:
        class beta:
            class messages:
                @staticmethod
                async def create(**kwargs):
                    raise RuntimeError("offline")

    stats = asyncio.run(analyze.generate_predictions(db=db, client=Failing()))
    assert stats.skip_reason is None
    assert stats.status == "failed"


def test_analyze_script_end_to_end(tmp_path):
    """Run analyze.py as the refresh route does: exit 0, a skipped row with
    origin 'refresh' and the result line last on stdout."""
    path = tmp_path / "e2e.db"
    get_db(str(path)).close()
    env = {k: v for k, v in os.environ.items()
           if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")}
    env.update(UFC_DB_PATH=str(path), UFC_RECORD_RUNS="1", UFC_RUN_ORIGIN="refresh",
               PYTHONPATH=str(SCRAPER_DIR))
    proc = subprocess.run([sys.executable, "analyze.py"], cwd=SCRAPER_DIR, env=env,
                          capture_output=True, text=True, timeout=60)
    assert proc.returncode == 0, proc.stderr
    last = proc.stdout.strip().splitlines()[-1]
    assert last.startswith(RUN_RESULT_PREFIX)
    assert json.loads(last[len(RUN_RESULT_PREFIX):])["status"] == "skipped"
    [row] = runs(path)
    assert (row["origin"], row["status"]) == ("refresh", "skipped")
