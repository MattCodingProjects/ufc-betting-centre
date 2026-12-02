import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

  it("treats an unreadable but recent lock file as held", () => {
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(lockPath, "");
    expect(acquireRefreshLock(lockPath, "refresh")).toBeNull();
  });
});
