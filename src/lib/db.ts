import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import { runMigrations } from "./migrate";

const SCHEMA_PATH = path.join(process.cwd(), "database", "schema.sql");

/** database/ufc.db, or UFC_DB_PATH (read when the connection is opened). */
export function dbPath(): string {
  return process.env.UFC_DB_PATH || path.join(process.cwd(), "database", "ufc.db");
}

// Next dev can evaluate this module more than once (per route bundle and on
// HMR). Keeping the handle on globalThis gives the process one connection, so
// schema.sql and the migrations run once per process. Concurrent openers
// (another module instance, a scraper) are serialised by BEGIN IMMEDIATE in
// runMigrations.
const store = globalThis as typeof globalThis & { __ufcDb?: Database.Database | null };

export function getDb(): Database.Database {
  if (!store.__ufcDb) {
    const file = dbPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new Database(file, { timeout: 10000 });
    try {
      db.pragma("journal_mode = WAL");
      db.pragma("foreign_keys = ON");
      db.exec(fs.readFileSync(SCHEMA_PATH, "utf-8"));
      runMigrations(db);
    } catch (err) {
      db.close();
      throw err;
    }
    store.__ufcDb = db;
  }
  return store.__ufcDb;
}

/** Close the shared connection; the next getDb() reopens (tests use this). */
export function closeDb(): void {
  if (store.__ufcDb) {
    store.__ufcDb.close();
    store.__ufcDb = null;
  }
}
