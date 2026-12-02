/**
 * Cross-process lock for the refresh pipeline, shared by POST /api/refresh
 * and scraper/run_all.py (scheduled runs). Mirrors scraper/refresh_lock.py:
 * keep the file format and the staleness rules in step.
 *
 * The lock is `<db file>.refresh.lock`, created exclusively (fs "wx") with
 * one JSON object { pid, origin, started_at, host, token }. It is stale, and
 * the next taker removes it, once the file has not been touched for 30
 * minutes (holders touch it at every step) or, except on Windows, when its
 * pid is no longer running on this host.
 *
 * Breaking a stale lock is race-free: the taker atomically renames the file
 * to a name of its own (`<lock>.stale-<random hex>`), re-reads that file and
 * deletes it only when it is the same stale lock it judged (same contents,
 * token included, and mtime). Otherwise (another taker broke the stale lock
 * and took a fresh one in between) the file is put back under the lock name
 * and the taker backs off.
 */
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

export const LOCK_SUFFIX = ".refresh.lock";
export const LOCK_STALE_MS = 30 * 60 * 1000;

export interface RefreshLockInfo {
  pid: number;
  origin: string;
  started_at: string;
  host: string;
  token: string;
}

export interface RefreshLock {
  path: string;
  token: string;
  /** Marks the lock as still in use (resets the staleness clock). */
  touch(): void;
  /** Removes the lock file if it is still ours. Never throws. */
  release(): void;
}

/** `<db file>.refresh.lock`, next to the database. */
export function refreshLockPath(dbFile: string): string {
  return path.resolve(dbFile) + LOCK_SUFFIX;
}

function hostname(): string {
  try {
    return os.hostname();
  } catch {
    return "";
  }
}

function pidAlive(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to another user.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The lock's contents (null when unreadable) and mtime, or null when there is no file. */
export function readRefreshLock(
  lockPath: string
): { info: Partial<RefreshLockInfo> | null; mtimeMs: number } | null {
  let mtimeMs: number;
  try {
    mtimeMs = fs.statSync(lockPath).mtimeMs;
  } catch {
    return null;
  }
  let info: Partial<RefreshLockInfo> | null = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      info = parsed as Partial<RefreshLockInfo>;
    }
  } catch {
    // Empty or half-written: its holder is writing it right now.
  }
  return { info, mtimeMs };
}

export function isRefreshLockStale(
  info: Partial<RefreshLockInfo> | null,
  mtimeMs: number,
  now: number = Date.now(),
  platform: NodeJS.Platform = process.platform
): boolean {
  if (now - mtimeMs > LOCK_STALE_MS) return true;
  if (!info || platform === "win32") return false;
  // Another machine's pid cannot be checked from here.
  if (info.host && info.host !== hostname()) return false;
  return !pidAlive(info.pid);
}

type FoundLock = NonNullable<ReturnType<typeof readRefreshLock>>;

function sameLock(a: FoundLock | null, b: FoundLock): boolean {
  return a !== null && a.mtimeMs === b.mtimeMs && JSON.stringify(a.info) === JSON.stringify(b.info);
}

function errCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException).code;
}

/**
 * Removes the stale lock `found` (readRefreshLock's result) from lockPath.
 * Renames the file to a unique name first, so only one taker can grab it,
 * then checks that the grabbed file is the lock that was judged stale.
 * Returns true when it was removed (or was already gone), false when a
 * different lock was grabbed: that one is restored and the caller backs off.
 */
function breakStaleLock(lockPath: string, found: FoundLock): boolean {
  const grabbed = `${lockPath}.stale-${crypto.randomBytes(8).toString("hex")}`;
  try {
    fs.renameSync(lockPath, grabbed);
  } catch (err) {
    if (errCode(err) === "ENOENT") return true; // someone else broke it first
    throw err;
  }
  if (sameLock(readRefreshLock(grabbed), found)) {
    fs.rmSync(grabbed, { force: true });
    return true;
  }
  // Not the lock we judged stale: a fresh one taken meanwhile. Put it back
  // unless yet another lock has appeared (link fails when the path exists).
  try {
    fs.linkSync(grabbed, lockPath);
  } catch (err) {
    if (errCode(err) !== "EEXIST" && !fs.existsSync(lockPath)) {
      try {
        fs.renameSync(grabbed, lockPath);
      } catch {
        // nothing more to do
      }
    }
  }
  fs.rmSync(grabbed, { force: true });
  return false;
}

/**
 * Takes the lock, or returns null when another live run holds it. A stale
 * lock is removed (see breakStaleLock) and taking it is retried once.
 * Errors other than "file exists" (for example a read-only directory) are
 * thrown.
 */
export function acquireRefreshLock(lockPath: string, origin: string): RefreshLock | null {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const token = crypto.randomBytes(16).toString("hex");
  const info: RefreshLockInfo = {
    pid: process.pid,
    origin,
    started_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    host: hostname(),
    token,
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    let fd: number;
    try {
      fd = fs.openSync(lockPath, "wx", 0o644);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const found = readRefreshLock(lockPath);
      if (!found) continue; // released meanwhile
      if (!isRefreshLockStale(found.info, found.mtimeMs)) return null;
      if (!breakStaleLock(lockPath, found)) return null;
      continue;
    }
    try {
      fs.writeSync(fd, JSON.stringify(info));
    } finally {
      fs.closeSync(fd);
    }
    return {
      path: lockPath,
      token,
      touch() {
        try {
          const now = new Date();
          fs.utimesSync(lockPath, now, now);
        } catch {
          // gone or unwritable: nothing to keep alive
        }
      },
      release() {
        try {
          if (readRefreshLock(lockPath)?.info?.token === token) fs.rmSync(lockPath, { force: true });
        } catch {
          // best effort
        }
      },
    };
  }
  return null;
}
