"""Cross-process lock for the refresh pipeline.

The app's Refresh button (src/app/api/refresh/route.ts, via
src/lib/refreshLock.ts) and scheduled runs (run_all.py) both take this lock,
so two pipelines never write to the same database at once. Keep the file
format and the staleness rules in step with refreshLock.ts.

The lock is a file next to the database, `<db file>.refresh.lock`, created
with O_CREAT | O_EXCL and holding one JSON object:

    {"pid": 1234, "origin": "schedule", "started_at": "2026-12-02T16:41:39Z",
     "host": "my-laptop", "token": "<random hex>"}

A lock is stale, and the next taker removes it, when the file was last
touched more than LOCK_STALE_SECONDS ago (holders touch it at every step) or,
except on Windows, when its pid is no longer running on this host.

Breaking a stale lock is race-free: the taker atomically renames the file to
a name of its own, `<lock>.stale-<random hex>`, re-reads that file and
deletes it only when it is the same stale lock it judged (same contents,
token included, and mtime). When it is not (another taker broke the stale
lock and took a fresh one in between), the file is put back under the lock
name and the taker backs off.
"""

import json
import os
import secrets
import socket
import sys
import time
from datetime import datetime, timezone

LOCK_SUFFIX = ".refresh.lock"
LOCK_STALE_SECONDS = 30 * 60


def lock_path_for(db_path):
    """`<db file>.refresh.lock`, next to the database."""
    return os.path.abspath(db_path) + LOCK_SUFFIX


def _hostname():
    try:
        return socket.gethostname()
    except OSError:
        return ""


def pid_alive(pid):
    """True when a process with this pid exists (POSIX only)."""
    if not isinstance(pid, int) or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True  # exists, owned by another user
    except OSError:
        return False
    return True


def read_lock(path):
    """(info dict or None when unreadable, mtime) or None when there is no file."""
    try:
        mtime = os.stat(path).st_mtime
    except FileNotFoundError:
        return None
    try:
        with open(path, encoding="utf-8") as f:
            info = json.load(f)
        if not isinstance(info, dict):
            info = None
    except (OSError, ValueError):
        # Empty or half-written (its holder is writing it right now).
        info = None
    return info, mtime


def is_stale(info, mtime, now=None, platform=None):
    """Whether a lock may be broken: untouched for LOCK_STALE_SECONDS, or (not on
    Windows) its pid is dead on this host."""
    now = time.time() if now is None else now
    platform = platform or sys.platform
    if now - mtime > LOCK_STALE_SECONDS:
        return True
    if info is None or platform == "win32":
        return False
    if info.get("host") and info.get("host") != _hostname():
        return False  # another machine's pid: cannot check it
    return not pid_alive(info.get("pid"))


class RefreshLock:
    """A held lock. Use touch() between steps and release() when done."""

    def __init__(self, path, token):
        self.path = path
        self.token = token

    def touch(self):
        """Mark the lock as still in use (resets the staleness clock)."""
        try:
            os.utime(self.path, None)
        except OSError:
            pass

    def release(self):
        """Remove the lock file if it is still ours. Never raises."""
        try:
            found = read_lock(self.path)
            if found and found[0] and found[0].get("token") == self.token:
                os.unlink(self.path)
        except OSError:
            pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.release()
        return False


def _break_stale(path, found):
    """Remove the stale lock `found` (read_lock's result) from `path`.

    Renames the lock file to a unique name first, so only one taker can grab
    it, then checks that the grabbed file is the stale lock that was judged.
    Returns True when it was removed (or was already gone), False when a
    different lock was grabbed; that one is restored and the caller backs
    off.
    """
    grabbed = f"{path}.stale-{secrets.token_hex(8)}"
    try:
        os.rename(path, grabbed)
    except FileNotFoundError:
        return True  # someone else broke it first
    if read_lock(grabbed) == found:
        try:
            os.unlink(grabbed)
        except FileNotFoundError:
            pass
        return True
    # Not the lock we judged stale: a fresh one taken meanwhile. Put it back
    # unless yet another lock has appeared (os.link fails when path exists).
    try:
        os.link(grabbed, path)
    except FileExistsError:
        pass
    except OSError:
        if not os.path.exists(path):
            try:
                os.rename(grabbed, path)
            except OSError:
                pass
    try:
        os.unlink(grabbed)
    except FileNotFoundError:
        pass
    return False


def acquire(path, origin, now=None):
    """Take the lock. Returns a RefreshLock, or None when another live run holds it.

    A stale lock is removed (see _break_stale) and taking it is retried once.
    Errors other than "file exists" (for example a read-only directory) are
    raised.
    """
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    token = secrets.token_hex(16)
    info = {
        "pid": os.getpid(),
        "origin": origin,
        "started_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "host": _hostname(),
        "token": token,
    }
    for _ in range(2):
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644)
        except FileExistsError:
            found = read_lock(path)
            if found is None:
                continue  # released meanwhile
            held, mtime = found
            if not is_stale(held, mtime, now=now):
                return None
            if not _break_stale(path, found):
                return None
            continue
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(info, f)
        return RefreshLock(path, token)
    return None


def describe(path):
    """One line about who holds the lock at `path`, for messages."""
    found = read_lock(path)
    if found is None:
        return "free"
    info, mtime = found
    touched = datetime.fromtimestamp(mtime, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    if not info:
        return f"held (unreadable lock file, last touched {touched})"
    return (
        f"held by origin={info.get('origin')} pid={info.get('pid')} "
        f"host={info.get('host')} started_at={info.get('started_at')} "
        f"last touched {touched}"
    )
