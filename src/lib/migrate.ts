// Schema migration runner for the Next.js server.
//
// database/schema.sql is the frozen baseline. Schema changes live in
// database/migrations/NNNN_slug.sql and are applied once, in file name order,
// and recorded in schema_migrations. scraper/migrate.py implements the same
// algorithm for the Python scrapers; keep the two in step (see the docstring
// there for the full description).
//
// This file only uses erasable TypeScript syntax and Node built-ins, so Node
// can load it directly (scraper/tests/test_migrations.py runs it through
// `node` for the parity check).

import fs from "fs";
import path from "path";
import type Database from "better-sqlite3";

export const MIGRATIONS_DIR = path.join(process.cwd(), "database", "migrations");
export const BACKUP_KEEP = 5;

const ADD_COLUMN_RE =
  /^ALTER\s+TABLE\s+["`[]?(\w+)["`\]]?\s+ADD\s+(?:COLUMN\s+)?["`[]?(\w+)/i;

export interface MigrationFile {
  id: string;
  file: string;
}

/** Every *.sql file in the directory, sorted by file name. */
export function listMigrations(dir: string = MIGRATIONS_DIR): MigrationFile[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((n) => n.endsWith(".sql"))
    .sort()
    .map((n) => ({ id: n.slice(0, -".sql".length), file: path.join(dir, n) }));
}

/**
 * Split a migration file into statements on ";" outside quotes and comments.
 * Returns statements with comments removed and whitespace trimmed (the same
 * output as split_statements in scraper/migrate.py); comment-only text is
 * dropped. A trailing statement without ";" and an unterminated block
 * comment are errors.
 */
export function splitStatements(sql: string): string[] {
  const statements: string[] = [];
  let buf = "";
  let quote: string | null = null;
  let i = 0;
  const n = sql.length;
  const flush = () => {
    const stmt = buf.trim();
    if (stmt.replace(/;+$/, "").trim()) statements.push(stmt);
    buf = "";
  };
  while (i < n) {
    const c = sql[i];
    if (quote) {
      buf += c;
      if (c === quote) quote = null;
      i += 1;
    } else if (c === "'" || c === '"' || c === "`") {
      quote = c;
      buf += c;
      i += 1;
    } else if (sql.startsWith("--", i)) {
      const j = sql.indexOf("\n", i);
      i = j === -1 ? n : j;
    } else if (sql.startsWith("/*", i)) {
      const j = sql.indexOf("*/", i + 2);
      // Without this check the rest of the file would silently vanish.
      if (j === -1) throw new Error("unterminated block comment");
      i = j + 2;
      buf += " ";
    } else if (c === ";") {
      buf += c;
      i += 1;
      flush();
    } else {
      buf += c;
      i += 1;
    }
  }
  const rest = buf.trim();
  if (rest) {
    throw new Error(`incomplete SQL statement (missing ';'?): ${rest.slice(0, 80)}`);
  }
  return statements;
}

function appliedIds(db: Database.Database): Set<string> {
  const rows = db.prepare("SELECT id FROM schema_migrations").all() as { id: string }[];
  return new Set(rows.map((r) => r.id));
}

function hasData(db: Database.Database): boolean {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' " +
        "AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'",
    )
    .all() as { name: string }[];
  return tables.some((t) => db.prepare(`SELECT 1 FROM "${t.name}" LIMIT 1`).get() !== undefined);
}

function dbFile(db: Database.Database): string | null {
  const rows = db.prepare("PRAGMA database_list").all() as { name: string; file: string }[];
  const main = rows.find((r) => r.name === "main");
  return main && main.file ? main.file : null;
}

function utcStamp(): string {
  // 2026-12-02T15:30:00.123Z -> 20261202T153000123Z (same as migrate.py)
  return new Date().toISOString().replace(/[-:]/g, "").replace(".", "");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Delete all but the newest `keep` <stem>-*-pre-*.db files. Newest means
 * latest timestamp, then highest -N suffix (a same-millisecond "-2.db" is
 * newer than its sibling but sorts before it by name).
 */
export function pruneBackups(backupDir: string, stem: string, keep: number = BACKUP_KEEP): void {
  const pattern = new RegExp(`^${escapeRegExp(stem)}-(\\d{8}T\\d{9}Z)-pre-(.+?)(?:-(\\d+))?\\.db$`);
  const found: { stamp: string; n: number; name: string }[] = [];
  for (const name of fs.readdirSync(backupDir)) {
    const m = pattern.exec(name);
    if (m) found.push({ stamp: m[1], n: m[3] ? Number(m[3]) : 1, name });
  }
  const cmp = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);
  found.sort((a, b) => cmp(a.stamp, b.stamp) || cmp(a.n, b.n) || cmp(a.name, b.name));
  for (const { name } of found.slice(0, Math.max(0, found.length - keep))) {
    try {
      fs.unlinkSync(path.join(backupDir, name));
    } catch {
      // Another process may have removed it already.
    }
  }
}

/**
 * Create an empty <base>.db (or <base>-2.db, -3, ...) and return its path.
 * The "wx" flag makes the claim atomic: two runners started in the same
 * millisecond never get the same name (an existsSync check followed by
 * VACUUM INTO could hand both the same one).
 */
function claimBackupName(backupDir: string, base: string): string {
  let target = path.join(backupDir, `${base}.db`);
  for (let k = 2; ; k += 1) {
    try {
      fs.closeSync(fs.openSync(target, "wx"));
      return target;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      target = path.join(backupDir, `${base}-${k}.db`);
    }
  }
}

/** VACUUM INTO <db dir>/backups/; returns the backup path or null. */
export function backupDatabase(
  db: Database.Database,
  firstPendingId: string,
  keep: number = BACKUP_KEEP,
): string | null {
  const file = dbFile(db);
  if (!file) return null;
  const backupDir = path.join(path.dirname(file), "backups");
  fs.mkdirSync(backupDir, { recursive: true });
  const stem = path.basename(file, path.extname(file));
  const target = claimBackupName(backupDir, `${stem}-${utcStamp()}-pre-${firstPendingId}`);
  try {
    // VACUUM INTO accepts an existing empty file as its target.
    db.prepare("VACUUM INTO ?").run(target);
  } catch (err) {
    try {
      fs.unlinkSync(target);
    } catch {
      // nothing to clean up
    }
    throw err;
  }
  pruneBackups(backupDir, stem, keep);
  return target;
}

function columnExists(db: Database.Database, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[];
  return cols.some((c) => c.name.toLowerCase() === column.toLowerCase());
}

function applyStatement(db: Database.Database, stmt: string): void {
  const m = ADD_COLUMN_RE.exec(stmt);
  if (m && columnExists(db, m[1], m[2])) return;
  db.exec(stmt);
}

/**
 * Apply pending migrations; returns the ids applied by this call.
 * Safe to call from several processes or module instances at once:
 * BEGIN IMMEDIATE serialises them and pending ids are re-read under the lock.
 */
export function runMigrations(db: Database.Database, dir: string = MIGRATIONS_DIR): string[] {
  if (db.inTransaction) {
    throw new Error("runMigrations needs a connection outside a transaction");
  }
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (" +
      "id TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))",
  );
  const migrations = listMigrations(dir);
  const pending = migrations.filter((m) => !appliedIds(db).has(m.id));
  if (pending.length === 0) return [];

  if (hasData(db)) backupDatabase(db, pending[0].id);

  const applied: string[] = [];
  db.exec("BEGIN IMMEDIATE");
  try {
    const done = appliedIds(db);
    for (const m of migrations) {
      if (done.has(m.id)) continue;
      for (const stmt of splitStatements(fs.readFileSync(m.file, "utf-8"))) {
        applyStatement(db, stmt);
      }
      db.prepare("INSERT INTO schema_migrations (id) VALUES (?)").run(m.id);
      applied.push(m.id);
    }
    db.exec("COMMIT");
  } catch (err) {
    if (db.inTransaction) db.exec("ROLLBACK");
    throw err;
  }
  return applied;
}
