"""run_all.py (scheduled pipeline runs) and the shared refresh lock."""

import json
import os
import re
import signal
import socket
import sqlite3
import subprocess
import sys
import time

import pytest

import refresh_lock
import run_all
from common import get_db
from conftest import SCRAPER_DIR

RUN_ALL = str(SCRAPER_DIR / "run_all.py")
STEPS, _ = run_all.load_steps()
KEYS = [s["key"] for s in STEPS]


def dead_pid():
    proc = subprocess.Popen([sys.executable, "-c", ""])
    proc.wait()
    return proc.pid


FAKE = """\
import json, os, sys
key = {key!r}
lock = os.environ["UFC_DB_PATH"] + ".refresh.lock"
held = "yes" if os.path.exists(lock) else "no"
print(f"hello from {{key}} origin={{os.environ.get('UFC_RUN_ORIGIN')}} lock={{held}}")
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ran.txt"), "a") as f:
    f.write(key + "\\n")
behaviour = {behaviour!r}
if behaviour == "crash":
    print("Traceback: boom", file=sys.stderr)
    sys.exit(1)
if behaviour == "silent":
    sys.exit(0)
if behaviour == "hang":
    import time
    print("hanging", flush=True)
    time.sleep(60)
    sys.exit(0)
status, code = behaviour
print("UFC_RUN_RESULT " + json.dumps({{
    "scraper": key, "status": status, "exit_code": code,
    "skip_reason": "no key" if status == "skipped" else None,
    "message": f"{{status}} message", "recorded": True,
    "counts": {{"inserted": 0, "updated": 0, "unchanged": 0, "skipped": 0, "failed": 0}},
}}))
sys.exit(code)
"""


@pytest.fixture
def steps_dir(tmp_path):
    """Fake step scripts; call make(key=behaviour) to set them up (default success)."""
    d = tmp_path / "steps"
    d.mkdir()

    def make(**behaviours):
        for s in STEPS:
            behaviour = behaviours.get(s["key"], ("success", 0))
            (d / s["script"]).write_text(FAKE.format(key=s["key"], behaviour=behaviour))
        return d

    return make


def ran(d):
    path = d / "ran.txt"
    return path.read_text().split() if path.exists() else []


def run(d, db_path, *args, extra_env=None):
    env = dict(os.environ, UFC_DB_PATH=str(db_path))
    env.update(extra_env or {})
    return subprocess.run(
        [sys.executable, RUN_ALL, "--steps-dir", str(d), *args],
        capture_output=True, text=True, encoding="utf-8", env=env, timeout=60,
    )


def lock_file(db_path):
    return str(db_path) + ".refresh.lock"


# --- the pipeline ------------------------------------------------------------


def test_runs_every_step_in_order_with_schedule_origin(steps_dir, tmp_path):
    d = steps_dir()
    db_path = tmp_path / "x.db"
    proc = run(d, db_path)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert ran(d) == KEYS
    out = proc.stdout
    # Streamed with a prefix; the lock is held while each step runs.
    for key in KEYS:
        assert f"[{key}] hello from {key} origin=schedule lock=yes" in out
    assert "[run_all] Summary" in out
    assert "[run_all] OK" in out
    assert not os.path.exists(lock_file(db_path))


def test_same_steps_as_the_refresh_route():
    assert KEYS == ["events", "fighters", "social", "critics", "analyze"]
    for s in STEPS:
        assert (SCRAPER_DIR / s["script"]).is_file()


def test_failed_step_exits_1_and_keeps_going(steps_dir, tmp_path):
    d = steps_dir(critics="crash", fighters=("failed", 1))
    proc = run(d, tmp_path / "x.db")
    assert proc.returncode == 1
    assert ran(d) == KEYS
    assert "[critics] Traceback: boom" in proc.stdout
    assert "[run_all] FAILED: fighters, critics" in proc.stdout
    summary = proc.stdout.split("[run_all] Summary", 1)[1]
    assert re.search(r"critics\s+FAILED\s+1\s", summary)
    assert not os.path.exists(lock_file(tmp_path / "x.db"))


def test_partial_and_skipped_exit_0_but_are_flagged(steps_dir, tmp_path):
    d = steps_dir(fighters=("partial", 0), analyze=("skipped", 0))
    proc = run(d, tmp_path / "x.db")
    assert proc.returncode == 0, proc.stdout
    assert "DONE WITH WARNINGS: partial data from fighters" in proc.stdout
    assert "[run_all] Skipped: analyze" in proc.stdout
    summary = proc.stdout.split("[run_all] Summary", 1)[1]
    assert "PARTIAL" in summary and "SKIPPED" in summary and "no key" in summary


def test_only_and_skip_keep_pipeline_order(steps_dir, tmp_path):
    d = steps_dir()
    proc = run(d, tmp_path / "x.db", "--only", "critics,events")
    assert proc.returncode == 0, proc.stdout
    assert ran(d) == ["events", "critics"]
    (d / "ran.txt").unlink()
    proc = run(d, tmp_path / "x.db", "--skip", "analyze,social")
    assert proc.returncode == 0
    assert ran(d) == ["events", "fighters", "critics"]


def test_unknown_step_is_a_usage_error(steps_dir, tmp_path):
    d = steps_dir()
    proc = run(d, tmp_path / "x.db", "--only", "events,bogus")
    assert proc.returncode == 2
    assert "unknown step bogus" in proc.stderr
    assert ran(d) == []


def test_dry_run_prints_the_plan_and_runs_nothing(steps_dir, tmp_path):
    d = steps_dir()
    db_path = tmp_path / "x.db"
    proc = run(d, db_path, "--dry-run", "--skip", "analyze")
    assert proc.returncode == 0
    assert ran(d) == []
    assert "1. events    Scraping events (scrape_events.py)" in proc.stdout
    assert "left out: analyze" in proc.stdout
    assert f"lock:     {lock_file(db_path)} (free)" in proc.stdout
    assert not os.path.exists(lock_file(db_path))


def test_locked_exits_2_without_running(steps_dir, tmp_path):
    d = steps_dir()
    db_path = tmp_path / "x.db"
    held = json.dumps({"pid": os.getpid(), "origin": "refresh", "started_at": "now",
                       "host": socket.gethostname(), "token": "app"})
    with open(lock_file(db_path), "w") as f:
        f.write(held)
    proc = run(d, db_path)
    assert proc.returncode == 2
    assert ran(d) == []
    assert "another refresh is already running" in proc.stdout
    assert "origin=refresh" in proc.stdout
    with open(lock_file(db_path)) as f:
        assert f.read() == held


def test_stale_lock_is_broken(steps_dir, tmp_path):
    d = steps_dir()
    db_path = tmp_path / "x.db"
    with open(lock_file(db_path), "w") as f:
        json.dump({"pid": dead_pid(), "origin": "refresh", "host": socket.gethostname(),
                   "token": "gone"}, f)
    proc = run(d, db_path, "--only", "events")
    assert proc.returncode == 0, proc.stdout
    assert ran(d) == ["events"]
    assert not os.path.exists(lock_file(db_path))


@pytest.mark.skipif(not hasattr(signal, "SIGTERM") or os.name == "nt", reason="POSIX signals")
def test_sigterm_during_the_first_step_exits_130_and_releases_the_lock(steps_dir, tmp_path):
    first = KEYS[0]
    d = steps_dir(**{first: "hang"})
    db_path = tmp_path / "x.db"
    proc = subprocess.Popen(
        [sys.executable, RUN_ALL, "--steps-dir", str(d)],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
        env=dict(os.environ, UFC_DB_PATH=str(db_path)),
    )
    out = []
    try:
        deadline = time.time() + 30
        for line in proc.stdout:
            out.append(line)
            if f"[{first}] hanging" in line or time.time() > deadline:
                break
        assert any(f"[{first}] hanging" in l for l in out), "".join(out)
        assert os.path.exists(lock_file(db_path))
        proc.send_signal(signal.SIGTERM)
        rest, _ = proc.communicate(timeout=30)
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
    text = "".join(out) + rest
    assert proc.returncode == 130, text
    assert "Traceback" not in text
    assert "[run_all] interrupted, stopping." in text
    assert "[run_all] no step finished" in text
    assert "[run_all] INTERRUPTED after 0 finished step(s)" in text
    assert ran(d) == [first]
    assert not os.path.exists(lock_file(db_path))


def test_summary_without_results_prints_no_table(capsys):
    run_all.print_summary([], 0.0, interrupted=True)
    out = capsys.readouterr().out
    assert "no step finished" in out
    assert "INTERRUPTED" in out


def test_relative_db_path_is_resolved_against_the_repo_root(steps_dir, tmp_path):
    d = steps_dir()
    elsewhere = tmp_path / "cron-cwd"
    elsewhere.mkdir()
    target = tmp_path / "rel.db"
    rel = os.path.relpath(target, run_all.REPO_ROOT)
    assert not os.path.isabs(rel)
    env = dict(os.environ, UFC_DB_PATH=rel)
    plan = subprocess.run(
        [sys.executable, RUN_ALL, "--steps-dir", str(d), "--dry-run"],
        capture_output=True, text=True, cwd=elsewhere, timeout=60, env=env,
    )
    assert f"database: {target}" in plan.stdout, plan.stdout
    proc = subprocess.run(
        [sys.executable, RUN_ALL, "--steps-dir", str(d), "--only", "events"],
        capture_output=True, text=True, cwd=elsewhere, timeout=60, env=env,
    )
    assert proc.returncode == 0, proc.stdout
    # The step got the absolute path and saw the lock next to it.
    assert "lock=yes" in proc.stdout
    assert os.listdir(elsewhere) == []


def test_resolve_db_path():
    assert run_all.resolve_db_path("database/x.db", root="/repo") == os.path.abspath("/repo/database/x.db")
    assert run_all.resolve_db_path("/abs/x.db", root="/repo") == os.path.abspath("/abs/x.db")


def test_records_failed_rows_for_steps_that_did_not_record(steps_dir, tmp_path):
    db_path = tmp_path / "rec.db"
    get_db(str(db_path)).close()
    d = steps_dir(critics="crash")
    proc = run(d, db_path, "--only", "events,critics,analyze",
               extra_env={"UFC_RECORD_RUNS": "1"})
    assert proc.returncode == 1
    conn = sqlite3.connect(db_path)
    try:
        rows = conn.execute("SELECT scraper, origin, status, message FROM scraper_runs").fetchall()
    finally:
        conn.close()
    # The fake scripts claim they recorded their own rows; only the crash is added.
    assert len(rows) == 1
    scraper, origin, status, message = rows[0]
    assert (scraper, origin, status) == ("critics", "schedule", "failed")
    assert "Traceback: boom" in message


def test_silent_exit_0_counts_as_success(steps_dir, tmp_path):
    d = steps_dir(events="silent")
    proc = run(d, tmp_path / "x.db", "--only", "events")
    assert proc.returncode == 0
    assert "[run_all] OK" in proc.stdout


# --- helpers -----------------------------------------------------------------


def test_parse_run_result_takes_the_last_valid_line():
    lines = [
        'UFC_RUN_RESULT {"status": "success"}',
        "noise",
        'UFC_RUN_RESULT {"status": "partial", "message": "m"}',
        "UFC_RUN_RESULT not json",
        'UFC_RUN_RESULT {"status": "bogus"}',
    ]
    assert run_all.parse_run_result(lines) == {"status": "partial", "message": "m"}
    assert run_all.parse_run_result(["nothing"]) is None


def test_load_env_files_fills_only_missing_keys(tmp_path):
    (tmp_path / ".env.local").write_text(
        "# comment\nANTHROPIC_API_KEY='sk-local'\nexport REDDIT_USER_AGENT=\"ua\"\nSET=local\n"
    )
    (tmp_path / ".env").write_text("ANTHROPIC_API_KEY=sk-env\nONLY_ENV=1\nbad line\n")
    env = {"SET": "already"}
    read = run_all.load_env_files(env, root=str(tmp_path))
    assert len(read) == 2
    assert env == {"SET": "already", "ANTHROPIC_API_KEY": "sk-local",
                   "REDDIT_USER_AGENT": "ua", "ONLY_ENV": "1"}


def test_schedule_is_an_accepted_origin(monkeypatch):
    import common

    monkeypatch.setenv("UFC_RUN_ORIGIN", "schedule")
    assert common.run_origin() == "schedule"


# --- refresh_lock --------------------------------------------------------------


def test_lock_is_exclusive_and_released(tmp_path):
    path = refresh_lock.lock_path_for(str(tmp_path / "db" / "ufc.db"))
    assert path == str(tmp_path / "db" / "ufc.db.refresh.lock")
    first = refresh_lock.acquire(path, "schedule")
    assert first is not None
    info, _ = refresh_lock.read_lock(path)
    assert info["pid"] == os.getpid() and info["origin"] == "schedule"
    assert info["started_at"].endswith("Z")
    assert refresh_lock.acquire(path, "schedule") is None
    first.release()
    assert not os.path.exists(path)
    with refresh_lock.acquire(path, "schedule") as again:
        assert again is not None
    assert not os.path.exists(path)


def test_release_leaves_a_lock_taken_over_by_someone_else(tmp_path):
    path = str(tmp_path / "a.lock")
    mine = refresh_lock.acquire(path, "schedule")
    with open(path, "w") as f:
        json.dump({"pid": os.getpid(), "token": "other"}, f)
    mine.release()
    assert os.path.exists(path)


def test_staleness_rules():
    now = time.time()
    live = {"pid": os.getpid(), "host": socket.gethostname()}
    stale_age = refresh_lock.LOCK_STALE_SECONDS + 1
    assert not refresh_lock.is_stale(live, now, now=now)
    assert refresh_lock.is_stale(live, now - stale_age, now=now)
    assert refresh_lock.is_stale(dict(live, pid=dead_pid()), now, now=now)
    # Windows: timestamp only (os.kill there would terminate the process).
    assert not refresh_lock.is_stale(dict(live, pid=dead_pid()), now, now=now, platform="win32")
    assert refresh_lock.is_stale(live, now - stale_age, now=now, platform="win32")
    # Another host's pid cannot be checked; a half-written file counts as held.
    assert not refresh_lock.is_stale({"pid": dead_pid(), "host": "elsewhere"}, now, now=now)
    assert not refresh_lock.is_stale(None, now, now=now)


def test_touch_keeps_an_old_lock_alive(tmp_path):
    path = str(tmp_path / "a.lock")
    mine = refresh_lock.acquire(path, "schedule")
    old = time.time() - refresh_lock.LOCK_STALE_SECONDS - 60
    os.utime(path, (old, old))
    mine.touch()
    _, mtime = refresh_lock.read_lock(path)
    assert time.time() - mtime < 60
    mine.release()


def test_stale_lock_is_taken_over(tmp_path):
    path = str(tmp_path / "a.lock")
    with open(path, "w") as f:
        json.dump({"pid": os.getpid(), "host": socket.gethostname(), "token": "old"}, f)
    old = time.time() - refresh_lock.LOCK_STALE_SECONDS - 60
    os.utime(path, (old, old))
    mine = refresh_lock.acquire(path, "schedule")
    assert mine is not None
    assert refresh_lock.read_lock(path)[0]["token"] == mine.token
    mine.release()


def test_unreadable_recent_lock_is_held(tmp_path):
    path = str(tmp_path / "a.lock")
    open(path, "w").close()
    assert refresh_lock.acquire(path, "schedule") is None
    assert "unreadable" in refresh_lock.describe(path)


def _stale_lock(path, token="old"):
    with open(path, "w") as f:
        json.dump({"pid": dead_pid(), "host": socket.gethostname(), "token": token}, f)


def test_racing_takers_of_a_stale_lock_never_delete_a_fresh_one(tmp_path, monkeypatch):
    """B judges the lock stale; right before B removes it, A breaks it and
    takes a fresh lock. B must leave A's lock in place and back off."""
    path = str(tmp_path / "a.lock")
    _stale_lock(path)
    real_unlink, real_rename = os.unlink, os.rename
    state = {"a": None, "raced": False}

    def race_first(op):
        def wrapper(src, *args, **kwargs):
            if not state["raced"] and os.fspath(src) == path:
                state["raced"] = True
                state["a"] = refresh_lock.acquire(path, "refresh")  # A, start to finish
            return op(src, *args, **kwargs)
        return wrapper

    monkeypatch.setattr(os, "unlink", race_first(real_unlink))
    monkeypatch.setattr(os, "rename", race_first(real_rename))
    b = refresh_lock.acquire(path, "schedule")
    monkeypatch.undo()

    a = state["a"]
    assert state["raced"] and a is not None
    assert b is None
    found = refresh_lock.read_lock(path)
    assert found is not None and found[0]["token"] == a.token
    # No grabbed copies are left behind.
    assert sorted(os.listdir(tmp_path)) == ["a.lock"]
    a.release()
    assert not os.path.exists(path)


def test_stale_lock_already_broken_by_someone_else_is_taken(tmp_path, monkeypatch):
    """B judges the lock stale; another taker deletes it (and releases) before
    B renames it. B then takes the lock."""
    path = str(tmp_path / "a.lock")
    _stale_lock(path)
    real_rename = os.rename
    calls = []

    def vanish_then_rename(src, dst):
        if not calls and os.fspath(src) == path:
            os.unlink(path)
        calls.append(src)
        return real_rename(src, dst)

    monkeypatch.setattr(os, "rename", vanish_then_rename)
    b = refresh_lock.acquire(path, "schedule")
    monkeypatch.undo()
    assert b is not None
    assert refresh_lock.read_lock(path)[0]["token"] == b.token
    b.release()
