import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { TestProject } from "vitest/node";
import { runMigrations } from "../../src/lib/migrate";

const ROOT = path.resolve(__dirname, "..", "..");
const REAL_DB = path.join(ROOT, "database", "ufc.db");

/**
 * Builds the seeded template database once per run by running the offline
 * demo seed against UFC_TEST_SEED_DB, then removes the scratch directory
 * when the run ends.
 */
export default function setup(project: TestProject) {
  const env = project.config.env as Record<string, string | undefined>;
  const seedDb = env.UFC_TEST_SEED_DB;
  const tmpDir = env.UFC_TEST_TMPDIR;
  if (!seedDb || !tmpDir) throw new Error("vitest config must set UFC_TEST_SEED_DB and UFC_TEST_TMPDIR");
  if (path.resolve(seedDb) === REAL_DB) throw new Error("refusing to seed the real database");

  fs.mkdirSync(path.dirname(seedDb), { recursive: true });
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(seedDb + suffix, { force: true });

  execFileSync("python3", [path.join(ROOT, "scraper", "seed_demo.py")], {
    cwd: ROOT,
    env: { ...process.env, UFC_DB_PATH: seedDb },
    stdio: "pipe",
  });

  // Bring the template to the current schema the way the app does, so each
  // per-file copy opens without pending migrations, then fold any WAL content
  // into the main file so tests can copy a single file.
  const db = new Database(seedDb);
  runMigrations(db);
  db.pragma("wal_checkpoint(TRUNCATE)");
  db.pragma("journal_mode = DELETE");
  db.close();

  fs.rmSync(path.join(path.dirname(seedDb), "backups"), { recursive: true, force: true });

  return () => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
}
