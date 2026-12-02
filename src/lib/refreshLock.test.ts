import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOCK_STALE_MS,
  acquireRefreshLock,
  isRefreshLockStale,
  readRefreshLock,
  refreshLockPath,
} from "./refreshLock";

let dir = "";
let lockPath = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(process.env.UFC_TEST_TMPDIR ?? os.tmpdir(), "lock-"));
  lockPath = refreshLockPath(path.join(dir, "db", "ufc.db"));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

function deadPid(): number {
  return spawnSync(process.execPath, ["-e", ""]).pid!;
}

describe("refreshLock", () => {
  it("lives next to the database", () => {
    expect(lockPath).toBe(path.join(dir, "db", "ufc.db.refresh.lock"));
  });

  it("is exclusive until released, and records pid, origin and start time", () => {
    const first = acquireRefreshLock(lockPath, "refresh");
    expect(first).not.toBeNull();
    const info = readRefreshLock(lockPath)!.info!;
    expect(info).toMatchObject({ pid: process.pid, origin: "refresh", host: os.hostname() });
    expect(info.started_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(acquireRefreshLock(lockPath, "refresh")).toBeNull();
    first!.release();
    expect(fs.existsSync(lockPath)).toBe(false);
    const second = acquireRefreshLock(lockPath, "refresh");
    expect(second).not.toBeNull();
    second!.release();
  });

  it("release() leaves a lock another process has since taken", () => {
    const mine = acquireRefreshLock(lockPath, "refresh")!;
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: "other" }));
    mine.release();
    expect(fs.existsSync(lockPath)).toBe(true);
  });

  it("touch() resets the staleness clock", () => {
    const mine = acquireRefreshLock(lockPath, "refresh")!;
    const old = new Date(Date.now() - LOCK_STALE_MS - 60_000);
    fs.utimesSync(lockPath, old, old);
    mine.touch();
    expect(Date.now() - readRefreshLock(lockPath)!.mtimeMs).toBeLessThan(60_000);
    mine.release();
  });

  it("is stale after 30 untouched minutes or when its pid is dead", () => {
    const now = Date.now();
    const live = { pid: process.pid, host: os.hostname() };
    expect(isRefreshLockStale(live, now, now)).toBe(false);
    expect(isRefreshLockStale(live, now - LOCK_STALE_MS - 1, now)).toBe(true);
    expect(isRefreshLockStale({ ...live, pid: deadPid() }, now, now)).toBe(true);
    // Windows: timestamp only.
    expect(isRefreshLockStale({ ...live, pid: deadPid() }, now, now, "win32")).toBe(false);
    expect(isRefreshLockStale(live, now - LOCK_STALE_MS - 1, now, "win32")).toBe(true);
    // Another host's pid cannot be checked; a half-written file is held.
    expect(isRefreshLockStale({ pid: deadPid(), host: "elsewhere" }, now, now)).toBe(false);
    expect(isRefreshLockStale(null, now, now)).toBe(false);
  });

  it("breaks a stale lock and takes it", () => {
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(lockPath, JSON.stringify({ pid: deadPid(), host: os.hostname(), token: "x" }));
    const mine = acquireRefreshLock(lockPath, "schedule");
    expect(mine).not.toBeNull();
    expect(readRefreshLock(lockPath)!.info!.origin).toBe("schedule");
    mine!.release();
  });

  it("never deletes a fresh lock taken by a racing taker of the same stale lock", () => {
    // B judges the lock stale; right before B removes it, A breaks it and
    // takes a fresh lock. B must leave A's lock in place and back off.
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(lockPath, JSON.stringify({ pid: deadPid(), host: os.hostname(), token: "old" }));
    const realRm = fs.rmSync;
    const realRename = fs.renameSync;
    let a: ReturnType<typeof acquireRefreshLock> = null;
    let raced = false;
    const raceFirst = (src: fs.PathLike) => {
      if (!raced && String(src) === lockPath) {
        raced = true;
        a = acquireRefreshLock(lockPath, "refresh"); // A, start to finish
      }
    };
    vi.spyOn(fs, "rmSync").mockImplementation((p, opts) => {
      raceFirst(p);
      realRm(p, opts);
    });
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      raceFirst(from);
      realRename(from, to);
    });
    const b = acquireRefreshLock(lockPath, "schedule");
    vi.restoreAllMocks();

    expect(raced).toBe(true);
    expect(a).not.toBeNull();
    expect(b).toBeNull();
    expect(readRefreshLock(lockPath)?.info?.token).toBe(a!.token);
    // No grabbed copies are left behind.
    expect(fs.readdirSync(path.dirname(lockPath))).toEqual([path.basename(lockPath)]);
    a!.release();
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it("takes a stale lock that another taker removed first", () => {
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(lockPath, JSON.stringify({ pid: deadPid(), host: os.hostname(), token: "old" }));
    const realRename = fs.renameSync;
    let first = true;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (first && String(from) === lockPath) fs.unlinkSync(lockPath);
      first = false;
      realRename(from, to);
    });
    const b = acquireRefreshLock(lockPath, "schedule");
    vi.restoreAllMocks();
    expect(b).not.toBeNull();
    expect(readRefreshLock(lockPath)?.info?.token).toBe(b!.token);
    b!.release();
  });

  it("treats an unreadable but recent lock file as held", () => {
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(lockPath, "");
    expect(acquireRefreshLock(lockPath, "refresh")).toBeNull();
  });
});
