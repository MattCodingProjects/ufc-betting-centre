import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll } from "vitest";

const REAL_DB = path.resolve(__dirname, "..", "..", "database", "ufc.db");

function removeDbFiles(file: string) {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) fs.rmSync(file + suffix, { force: true });
}

async function closeAppDb() {
  const mod = await import("@/lib/db");
  mod.closeDb();
}

/**
 * Gives the calling test file its own copy of the seeded demo database.
 * Registers beforeAll/afterAll hooks: the copy is made, UFC_DB_PATH points
 * at it and the app's cached connection is closed so the next getDb() opens
 * the copy. Import route modules dynamically (inside tests or hooks) so they
 * resolve the db module after the path is set.
 *
 * Returns a getter for the copy's path, valid once beforeAll has run.
 */
export function setupSeededDb(): () => string {
  let file = "";

  beforeAll(async () => {
    const seed = process.env.UFC_TEST_SEED_DB;
    const tmpDir = process.env.UFC_TEST_TMPDIR;
    if (!seed || !tmpDir) throw new Error("UFC_TEST_SEED_DB / UFC_TEST_TMPDIR not set");
    file = path.join(tmpDir, `test-${process.pid}-${crypto.randomUUID()}.db`);
    if (path.resolve(file) === REAL_DB) throw new Error("refusing to use database/ufc.db");
    fs.copyFileSync(seed, file);
    process.env.UFC_DB_PATH = file;
    await closeAppDb();
  });

  afterAll(async () => {
    await closeAppDb();
    if (file) removeDbFiles(file);
  });

  return () => {
    if (!file) throw new Error("setupSeededDb(): database not ready (call from tests or hooks)");
    return file;
  };
}

/** Opens a separate read-only connection, for recounting with raw SQL. */
export function openRawDb(file: string): Database.Database {
  return new Database(file, { readonly: true, fileMustExist: true });
}
