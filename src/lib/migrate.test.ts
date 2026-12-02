import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { backupDatabase, pruneBackups, runMigrations, splitStatements } from "./migrate";

describe("splitStatements", () => {
  it("splits on ';' outside quotes and comments", () => {
    const sql =
      "-- header; comment\n" +
      "CREATE TABLE t (a TEXT DEFAULT 'x;y', b TEXT); -- trailing; comment\n" +
      "/* block; */ INSERT INTO t (a) VALUES ('it''s; fine');\n";
    expect(splitStatements(sql)).toEqual([
      "CREATE TABLE t (a TEXT DEFAULT 'x;y', b TEXT);",
      "INSERT INTO t (a) VALUES ('it''s; fine');",
    ]);
  });

  it("rejects a trailing statement without ';'", () => {
    expect(() => splitStatements("CREATE TABLE t (a TEXT);\nALTER TABLE t ADD b TEXT\n")).toThrow(
      /incomplete SQL statement/
    );
  });

  it("rejects an unterminated block comment instead of dropping the rest", () => {
    const sql = "CREATE TABLE t (a TEXT);\n/* forgot to close\nALTER TABLE t ADD b TEXT;\n";
    expect(() => splitStatements(sql)).toThrow("unterminated block comment");
  });
});

describe("runMigrations", () => {
  it("applies nothing from a file with an unterminated block comment", () => {
    const dir = fs.mkdtempSync(path.join(process.env.UFC_TEST_TMPDIR ?? os.tmpdir(), "migs-"));
    fs.writeFileSync(
      path.join(dir, "0001_x.sql"),
      "CREATE TABLE t (a TEXT);\n/* forgot to close\nALTER TABLE t ADD b TEXT;\n"
    );
    const db = new Database(":memory:");
    try {
      expect(() => runMigrations(db, dir)).toThrow("unterminated block comment");
      expect(db.inTransaction).toBe(false);
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 't'").get()).toBeUndefined();
      expect(db.prepare("SELECT id FROM schema_migrations").all()).toEqual([]);
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(process.env.UFC_TEST_TMPDIR ?? os.tmpdir(), prefix));
}

describe("backupDatabase", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("claims the backup name atomically, even when an existence check would race", () => {
    const dir = tempDir("backup-race-");
    const db = new Database(path.join(dir, "ufc.db"));
    try {
      db.exec("CREATE TABLE t (a TEXT); INSERT INTO t VALUES ('x');");
      // Two runners in the same millisecond.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-02T15:30:00.123Z"));
      const first = backupDatabase(db, "0001_x");
      // The second runner checked for the name before the first wrote it.
      const realExists = fs.existsSync;
      vi.spyOn(fs, "existsSync").mockImplementation((p) =>
        String(p).includes(`${path.sep}backups${path.sep}`) ? false : realExists(p)
      );
      const second = backupDatabase(db, "0001_x");
      expect(path.basename(first!)).toBe("ufc-20261202T153000123Z-pre-0001_x.db");
      expect(path.basename(second!)).toBe("ufc-20261202T153000123Z-pre-0001_x-2.db");
      for (const file of [first!, second!]) {
        const copy = new Database(file, { readonly: true });
        try {
          expect(copy.prepare("SELECT a FROM t").all()).toEqual([{ a: "x" }]);
        } finally {
          copy.close();
        }
      }
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("pruneBackups", () => {
  it("keeps the newest by timestamp, then -N suffix", () => {
    const dir = tempDir("backup-prune-");
    try {
      const names = [
        "ufc-20260101T000000000Z-pre-0001_x.db",
        "ufc-20260102T000000000Z-pre-0001_x.db",
        "ufc-20260102T000000000Z-pre-0001_x-2.db",
        "ufc-20260102T000000000Z-pre-0001_x-10.db",
        "unrelated.db",
      ];
      for (const n of names) fs.writeFileSync(path.join(dir, n), "");
      pruneBackups(dir, "ufc", 2);
      expect(fs.readdirSync(dir).sort()).toEqual([
        "ufc-20260102T000000000Z-pre-0001_x-10.db",
        "ufc-20260102T000000000Z-pre-0001_x-2.db",
        "unrelated.db",
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
