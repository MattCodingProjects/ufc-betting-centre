"""Run the whole refresh pipeline outside the app, for cron or Task Scheduler.

Runs the same steps, in the same order, as the app's Refresh button
(POST /api/refresh): the list comes from steps.json, which the route reads
too. Each script runs with this interpreter (sys.executable), from inside
scraper/, with UFC_RUN_ORIGIN=schedule, so its scraper_runs rows show up in
/api/status like any other run. Output is streamed with a `[step]` prefix
and a summary table is printed at the end.

    scraper/venv/bin/python scraper/run_all.py                 # all steps
    scraper/venv/bin/python scraper/run_all.py --only events,critics
    scraper/venv/bin/python scraper/run_all.py --skip analyze
    scraper/venv/bin/python scraper/run_all.py --dry-run       # print the plan only

Exit codes: 0 every step succeeded, saved part of its data (partial, flagged
in the summary) or was skipped; 1 a step failed; 2 another refresh holds the
lock (or the command line is invalid); 130 interrupted.

The lock (refresh_lock.py) is shared with the Refresh button, so a
scheduled run and a click never overlap. Keys the app reads from .env.local
(ANTHROPIC_API_KEY, REDDIT_USER_AGENT, ...) are loaded from the repository's
.env.local and .env when they are not already set.
"""

import argparse
import json
import os
import re
import signal
import subprocess
import sys
import threading
import time
from types import SimpleNamespace

SCRAPER_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(SCRAPER_DIR)
STEPS_FILE = os.path.join(SCRAPER_DIR, "steps.json")
ORIGIN = "schedule"
RUN_RESULT_PREFIX = "UFC_RUN_RESULT "
RUN_STATUSES = ("success", "partial", "failed", "skipped")
MESSAGE_MAX_CHARS = 500

EXIT_OK = 0
EXIT_FAILED = 1
EXIT_LOCKED = 2
EXIT_INTERRUPTED = 130


def load_steps(path=STEPS_FILE):
    """(steps, per-step timeout in seconds) from steps.json."""
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    return data["steps"], float(data.get("step_timeout_seconds", 600))


def parse_keys(value, known):
    keys = [k.strip() for k in (value or "").split(",") if k.strip()]
    unknown = [k for k in keys if k not in known]
    if unknown:
        raise argparse.ArgumentTypeError(
            f"unknown step {', '.join(unknown)} (steps: {', '.join(known)})"
        )
    return keys


def select_steps(steps, only=None, skip=None):
    """Steps in pipeline order, limited by --only and minus --skip."""
    return [
        s for s in steps
        if (not only or s["key"] in only) and s["key"] not in (skip or ())
    ]


def resolve_db_path(value, root=REPO_ROOT):
    """Absolute database path for UFC_DB_PATH: relative paths are resolved
    against the repository root, not the current directory."""
    return os.path.abspath(value if os.path.isabs(value) else os.path.join(root, value))


def load_env_files(env, root=REPO_ROOT):
    """Add KEY=VALUE pairs from .env.local, then .env, for keys not set yet.

    The app gets these from Next.js; a cron job does not, so this keeps a
    scheduled analyze.py from silently skipping for lack of ANTHROPIC_API_KEY.
    Returns the files read.
    """
    read = []
    for name in (".env.local", ".env"):
        path = os.path.join(root, name)
        try:
            with open(path, encoding="utf-8-sig") as f:
                lines = f.read().splitlines()
        except OSError:
            continue
        read.append(path)
        for line in lines:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[len("export "):].lstrip()
            key, sep, value = line.partition("=")
            key = key.strip()
            if not sep or not key or key in env:
                continue
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            env[key] = value
    return read


def parse_run_result(lines):
    """The last valid UFC_RUN_RESULT object in a step's output, or None."""
    for line in reversed(lines):
        line = line.strip()
        if not line.startswith(RUN_RESULT_PREFIX):
            continue
        try:
            data = json.loads(line[len(RUN_RESULT_PREFIX):])
        except ValueError:
            continue
        if isinstance(data, dict) and data.get("status") in RUN_STATUSES:
            return data
    return None


def _say(text=""):
    print(f"[run_all] {text}" if text else "", flush=True)


def run_step(step, python, steps_dir, env, timeout):
    """Run one script, streaming its output. Returns a result dict."""
    key = step["key"]
    started = time.time()
    started_utc = time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(started))
    lines = []
    try:
        proc = subprocess.Popen(
            [python, step["script"]],
            cwd=steps_dir,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
    except OSError as e:
        return {"key": key, "name": step["name"], "status": "failed", "exit_code": None,
                "seconds": 0.0, "started_at": started_utc, "result": None,
                "message": f"could not start Python: {e}"}

    def pump():
        for raw in proc.stdout:
            line = raw.rstrip("\r\n")
            lines.append(line)
            print(f"[{key}] {line}", flush=True)

    reader = threading.Thread(target=pump, daemon=True)
    reader.start()
    timed_out = False
    try:
        try:
            proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            timed_out = True
            proc.kill()
            proc.wait()
    except BaseException:
        # Interrupted (Ctrl+C, SIGTERM): do not leave the script running.
        proc.kill()
        proc.wait()
        raise
    finally:
        reader.join(timeout=5)

    code = proc.returncode
    result = None if timed_out else parse_run_result(lines)
    if timed_out:
        status = "failed"
        message = f"timed out after {timeout:g} s"
    elif code != 0:
        status = "failed"
        message = (result or {}).get("message") or _failure_message(lines) or f"exit code {code}"
    else:
        # Exit 0 without a result line counts as success, as in the route.
        status = result["status"] if result else "success"
        message = (result or {}).get("skip_reason") or (result or {}).get("message")
    return {"key": key, "name": step["name"], "status": status, "exit_code": code,
            "seconds": time.time() - started, "started_at": started_utc,
            "result": result, "message": message}


_LOG_PREFIX = re.compile(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [A-Z]+\s+\S+: ")


def _failure_message(lines):
    """A short reason for a failed step: its last ERROR log line (not the
    counters summary), else its last output line (a traceback's exception)."""
    kept = [l.strip() for l in lines
            if l.strip() and not l.strip().startswith(RUN_RESULT_PREFIX)]
    errors = [l for l in kept if " ERROR " in l and " summary: " not in l]
    line = (errors or kept or [""])[-1]
    return _LOG_PREFIX.sub("", line)[:MESSAGE_MAX_CHARS]


def record_missing_run(step_result, db_path):
    """Record a scraper_runs row for a step whose script did not record one
    (crash, kill, timeout, or `"recorded": false`), as the refresh route does.
    Best-effort and honours UFC_RECORD_RUNS, like common.record_run."""
    result = step_result["result"]
    if result and result.get("recorded"):
        return
    import logging

    import common

    counts = (result or {}).get("counts") or {}
    status = step_result["status"]
    stats = SimpleNamespace(
        name=step_result["key"],
        status=status,
        started_at=step_result["started_at"],
        message=(step_result["message"] or None) and step_result["message"][:MESSAGE_MAX_CHARS],
        **{k: int(counts.get(k) or 0)
           for k in ("inserted", "updated", "unchanged", "skipped", "failed")},
    )
    common.record_run(stats, origin=ORIGIN, path=db_path,
                      logger=logging.getLogger("scraper.run_all"))


def _clip(text, width):
    return text if len(text) <= width else text[: width - 3] + "..."


def print_summary(results, total_seconds, interrupted=False):
    """The summary table, then one verdict line. `results` may be empty (an
    interrupt during the first step), which prints no table."""
    _say()
    _say("Summary")
    header = ("STEP", "STATUS", "EXIT", "TIME", "MESSAGE")
    rows = [
        (r["key"], r["status"].upper(), "-" if r["exit_code"] is None else str(r["exit_code"]),
         f"{r['seconds']:.1f}s", _clip((r["message"] or "").replace("\n", " "), 80))
        for r in results
    ]
    if rows:
        widths = [max(len(row[i]) for row in (header, *rows)) for i in range(len(header))]
        for row in (header, *rows):
            _say("  ".join(cell.ljust(widths[i]) for i, cell in enumerate(row)).rstrip())
    else:
        _say("no step finished")
    failed = [r["key"] for r in results if r["status"] == "failed"]
    partial = [r["key"] for r in results if r["status"] == "partial"]
    skipped = [r["key"] for r in results if r["status"] == "skipped"]
    _say()
    if interrupted:
        _say(f"INTERRUPTED after {len(results)} finished step(s) ({total_seconds:.1f}s)")
    elif failed:
        _say(f"FAILED: {', '.join(failed)} ({total_seconds:.1f}s)")
    elif partial:
        _say(f"DONE WITH WARNINGS: partial data from {', '.join(partial)} ({total_seconds:.1f}s)")
    else:
        _say(f"OK ({total_seconds:.1f}s)")
    if skipped:
        _say(f"Skipped: {', '.join(skipped)}")


def build_parser(keys):
    parser = argparse.ArgumentParser(
        description="Run the refresh pipeline (the app's Refresh button) from the command line.",
        epilog="Exit codes: 0 ok (partial runs are flagged), 1 a step failed, "
               "2 another refresh is running.",
    )
    parser.add_argument("--only", type=lambda v: parse_keys(v, keys), default=None,
                        metavar="STEPS", help=f"comma-separated steps to run ({','.join(keys)})")
    parser.add_argument("--skip", type=lambda v: parse_keys(v, keys), default=None,
                        metavar="STEPS", help="comma-separated steps to leave out")
    parser.add_argument("--dry-run", action="store_true",
                        help="print the plan and exit without running anything")
    # Test hook: run the scripts from another directory (fake step scripts).
    parser.add_argument("--steps-dir", default=SCRAPER_DIR, help=argparse.SUPPRESS)
    return parser


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass

    steps, timeout = load_steps()
    keys = [s["key"] for s in steps]
    args = build_parser(keys).parse_args(argv)
    selected = select_steps(steps, args.only, args.skip)
    if not selected:
        _say("nothing to run: --only/--skip left no steps")
        return EXIT_FAILED

    steps_dir = os.path.abspath(args.steps_dir)
    env = dict(os.environ)
    env_files = load_env_files(env)
    # A relative UFC_DB_PATH is taken from the repository root (where the
    # app runs), not from wherever cron started us. Children run from
    # scraper/, so they get the absolute path, which the lock uses too.
    if env.get("UFC_DB_PATH"):
        env["UFC_DB_PATH"] = resolve_db_path(env["UFC_DB_PATH"])
        db_path = env["UFC_DB_PATH"]
    else:
        db_path = os.path.abspath(os.path.join(REPO_ROOT, "database", "ufc.db"))
    env.update({
        "PYTHONPATH": steps_dir,
        "PYTHONIOENCODING": "utf-8",
        "PYTHONUNBUFFERED": "1",
        "UFC_RUN_ORIGIN": ORIGIN,
    })

    import refresh_lock

    lock_path = refresh_lock.lock_path_for(db_path)

    if args.dry_run:
        _say("Plan (dry run, nothing is executed):")
        for i, s in enumerate(selected, 1):
            _say(f"  {i}. {s['key']:<9} {s['name']} ({s['script']})")
        left_out = [k for k in keys if k not in {s['key'] for s in selected}]
        if left_out:
            _say(f"  left out: {', '.join(left_out)}")
        _say(f"python:   {sys.executable}")
        _say(f"cwd:      {steps_dir}")
        _say(f"database: {db_path}")
        _say(f"lock:     {lock_path} ({refresh_lock.describe(lock_path)})")
        _say(f"origin:   {ORIGIN}; step timeout {timeout:g} s")
        _say(f"env files: {', '.join(env_files) or 'none'}")
        return EXIT_OK

    try:
        lock = refresh_lock.acquire(lock_path, ORIGIN)
    except OSError as e:
        _say(f"could not create the lock file {lock_path}: {e}")
        return EXIT_FAILED
    if lock is None:
        _say("another refresh is already running, not starting.")
        _say(f"lock {lock_path}: {refresh_lock.describe(lock_path)}")
        _say(f"If no refresh is running, delete that file (it also expires "
             f"{refresh_lock.LOCK_STALE_SECONDS // 60} minutes after its last update).")
        return EXIT_LOCKED

    def on_sigterm(signum, frame):
        raise KeyboardInterrupt

    previous = None
    if hasattr(signal, "SIGTERM"):
        try:
            previous = signal.signal(signal.SIGTERM, on_sigterm)
        except ValueError:
            previous = None  # not the main thread

    started = time.time()
    results = []
    try:
        _say(f"{len(selected)} step(s): {', '.join(s['key'] for s in selected)} "
             f"(database {db_path})")
        for i, step in enumerate(selected, 1):
            lock.touch()
            _say(f"Step {i}/{len(selected)}: {step['name']} ({step['script']})")
            result = run_step(step, sys.executable, steps_dir, env, timeout)
            results.append(result)
            try:
                record_missing_run(result, db_path)
            except Exception as e:  # noqa: BLE001 - recording is best-effort
                _say(f"could not record the {step['key']} run: {e}")
            _say(f"Step {i}/{len(selected)}: {step['key']} {result['status']}")
    except KeyboardInterrupt:
        _say("interrupted, stopping.")
        print_summary(results, time.time() - started, interrupted=True)
        return EXIT_INTERRUPTED
    finally:
        lock.release()
        if previous is not None:
            signal.signal(signal.SIGTERM, previous)

    print_summary(results, time.time() - started)
    return EXIT_FAILED if any(r["status"] == "failed" for r in results) else EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
