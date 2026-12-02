import path from "node:path";

// Runs in every test worker before any test file. Refuse to run if the
// database path could resolve to the real development database.
const REAL_DB = path.resolve(__dirname, "..", "..", "database", "ufc.db");
const dbPath = process.env.UFC_DB_PATH;
if (!dbPath) throw new Error("UFC_DB_PATH must be set for tests (see vitest.config.ts)");
if (path.resolve(dbPath) === REAL_DB) throw new Error("tests must not use database/ufc.db");
