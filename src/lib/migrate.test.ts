import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { runMigrations, splitStatements } from "./migrate";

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
