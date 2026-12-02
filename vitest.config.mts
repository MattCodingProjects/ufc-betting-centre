import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Every run gets its own scratch directory. Global setup seeds a template
// database there; each test file copies it (tests/helpers/db.ts), so tests
// never touch database/ufc.db and never see each other's writes.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ufc-vitest-"));
const seedDb = path.join(tmpDir, "seed.db");

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  test: {
    environment: "node",
    pool: "forks",
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    globalSetup: ["tests/setup/global-setup.ts"],
    setupFiles: ["tests/setup/guard.ts"],
    env: {
      UFC_DB_PATH: seedDb,
      UFC_TEST_SEED_DB: seedDb,
      UFC_TEST_TMPDIR: tmpDir,
    },
    testTimeout: 15000,
    hookTimeout: 60000,
  },
});
