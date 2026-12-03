# Setup / Boot Instructions

Cross-platform project (Mac + Windows). Code is shared via git; platform-specific build artifacts (`node_modules/`, `scraper/venv/`, native `.node` binaries, SQLite WAL files) are gitignored and must be set up locally on each machine.

Requirements on every machine:

- **Node 22.12 or newer** (22.x LTS or 24.x). Vitest 5, the test runner, refuses older Node versions.
- **Python 3.10 or newer** (the pinned Anthropic SDK needs it).

---

## First-time setup on a new machine

### Mac

```bash
# 1. Pull latest
git pull

# 2. Node deps (compiles better-sqlite3 native binary for this OS)
npm install

# 3. Python venv (requirements-dev.txt = requirements.txt + pytest)
python3 -m venv scraper/venv
scraper/venv/bin/pip install -r scraper/requirements-dev.txt

# 4. Env file (only needed once: copy from example and fill in your key)
cp .env.local.example .env.local
# then edit .env.local and set ANTHROPIC_API_KEY=sk-ant-...

# 5. Run
npm run dev
```

### Windows (PowerShell)

```powershell
git pull
npm install
python -m venv scraper\venv
scraper\venv\Scripts\pip install -r scraper\requirements-dev.txt
Copy-Item .env.local.example .env.local   # then edit and add ANTHROPIC_API_KEY
npm run dev
```

The database (`database/ufc.db`) is created on first use. Schema migrations run by themselves (see "Database migrations and backups" below), so there is no separate migrate step.

Optional settings go in `.env.local` too. The full list of environment variables is in [README.md](README.md#environment-variables). Two worth knowing about now:

- `REDDIT_USER_AGENT`: put your own Reddit username in it before scraping Reddit for real (see `scraper/README.md`).
- `SCRAPER_PYTHON`: the Python interpreter the REFRESH DATA button runs the scrapers with. It defaults to `scraper/venv/bin/python3` on Mac and `scraper\venv\Scripts\python.exe` on Windows, so you only need it if your venv lives somewhere else.

---

## Demo data (offline, no scraping)

If the scraper sites are unreachable (sandbox, CI, no network) or you just want the UI populated, seed fictional demo data instead:

```bash
python3 scraper/seed_demo.py           # creates database/ufc.db if needed and seeds it
python3 scraper/seed_demo.py --reset   # delete existing demo rows, then seed fresh
python3 scraper/seed_demo.py --remove  # delete demo rows only
```

On Windows use `python scraper\seed_demo.py` (same flags).

Stdlib only, so no venv is needed. It adds 3 upcoming and 2 recently completed events (all named `Demo ...`), invented fighters with full stats, AI picks, recommended bets, critic picks, social posts, results for the completed events (so accuracy, the past events archive and parlay grading have data), odds snapshots for the value panel, and a scraper run history for the LAST SYNC indicator. Nothing in it is real fight data. Event dates are relative to today, so **rerun with `--reset` when the upcoming events slip into the past** (the home page then shows fewer events and the past events archive grows). The script prints the event, fight and fighter ids to use in URLs.

`--reset` only touches demo rows; anything a real scrape stored stays.

---

## Scheduled refreshes (optional)

To scrape without opening the app, schedule `scraper/run_all.py` with the venv Python (`scraper/venv/bin/python scraper/run_all.py` on Mac, `scraper\venv\Scripts\python.exe scraper\run_all.py` on Windows, from the repository root). It runs the same steps as the Refresh button and shares its lock, so a scheduled run and a click never overlap. Cron and Task Scheduler examples are under "Scheduled runs" in [scraper/README.md](scraper/README.md).

---

## Running the tests

```bash
npm test                                      # Vitest (Mac and Windows)
scraper/venv/bin/python -m pytest scraper -q  # Mac
scraper\venv\Scripts\python -m pytest scraper -q   # Windows
```

- `npm test` builds its own throwaway database in a temp folder by running `python3 scraper/seed_demo.py`, so `python3` must be on your PATH (on Windows, if only `python` exists, install Python from python.org with the launcher or add a `python3` alias). Your real `database/ufc.db` is never touched.
- Vitest 5 declares `@types/node` `^22` (or 24 and newer) as a peer dependency, and `package.json` pins `@types/node` `^22` to match the Node 22 runtime. If `npm install` stops with an `ERESOLVE` peer dependency error, check that nothing downgraded `@types/node` below 22.
- The pytest suite runs fully offline against temporary databases.
- Browser smoke test (needs the dev server running and the `playwright` package installed globally): `node e2e/smoke.cjs http://localhost:3000 <folder outside the repo>`.

---

## Database migrations and backups

`database/schema.sql` is the baseline. Later schema changes are numbered files in `database/migrations/`. They are applied automatically, once each, by whichever opens the database first: the Next.js server, any scraper, or the demo seed. Applied ids are recorded in the `schema_migrations` table.

Before applying a migration to a database that already has data, the runner copies it to `database/backups/` (for example `ufc-20261202T183449156Z-pre-0001_events_source_url.db`) and keeps the newest 5. The folder is gitignored, so each machine has its own backups.

To restore a backup: stop the dev server, delete `database/ufc.db-wal` and `database/ufc.db-shm` if they exist, copy the backup over `database/ufc.db`, and start the server again (it re-applies any migrations the backup predates, taking a fresh backup first).

To migrate by hand: `python3 scraper/migrate.py` (or pass a database path).

---

## Switching between Mac and Windows (already set up before)

Each OS needs its own native `better-sqlite3` binary. After pulling new code on the OS you're switching back to:

```bash
# Mac OR Windows: same command
npm rebuild better-sqlite3
npm run dev
```

If you ever see a runtime error like `Could not locate the bindings file` or `/api/events` returns 500 immediately after switching machines, that's the symptom; `npm rebuild better-sqlite3` fixes it.

If `package.json` changed since you last worked on this machine (new dev dependencies such as Vitest), run `npm install` instead of just the rebuild.

### Mac-only: `Permission denied` on `node_modules/.bin/next`

If `npm run dev` fails immediately with `sh: .../node_modules/.bin/next: Permission denied` after switching back to Mac, the Unix shims in `node_modules/.bin/` lost their executable bit (Windows checkouts strip it). Restore it:

```bash
chmod +x node_modules/.bin/*
```

Same fix applies to any other shim hitting the same error (e.g. `eslint`, `tsc`, `vitest`).

### Mac-only: Turbopack cache panics, some routes 500

If `/`, `/api/events` etc. work but specific routes 500 with no app-code stack trace, check the dev-server log for:

```
TurbopackInternalError: Failed to restore task data (corrupted database or bug)
... Failed to deserialize AMQF from NNNNNNNN.meta for NNNNNNNN.sst
... ArrayLengthMismatch { required: X, found: Y }
```

That's Turbopack's persistent cache (`.next/cache/`) carrying binary state written by the other OS. Wipe and restart:

```bash
# stop dev server first
rm -rf .next
npm run dev
```

### Why all three Mac-switchback issues happen at once

The project lives under `~/Documents/`, which iCloud Drive syncs by default. So the Windows session's `node_modules/.bin/` shims, `.next/cache/`, and `scraper/venv/Scripts/` get synced down to the Mac alongside the source code. Three symptoms, one mechanism:

| Symptom | Caused by syncing | Fix |
|---|---|---|
| `/api/events` 500 with sqlite bindings error | Wrong-arch `better_sqlite3.node` from Windows | `npm rebuild better-sqlite3` |
| `Permission denied` on `.bin/next` | Unix exec bit stripped by Windows checkout | `chmod +x node_modules/.bin/*` |
| Some routes 500 with `TurbopackInternalError` | Windows-written `.next/cache/*.sst` files | `rm -rf .next` |

Doing all three (rebuild, then chmod, then rm .next, then dev) is a safe one-shot reset after any Mac/Windows switch.

---

## What lives where (and why it doesn't conflict cross-platform)

| Path | Status | Reason |
|---|---|---|
| `node_modules/` | gitignored | Different OS = different native binaries (`better_sqlite3.node` is Mach-O on Mac, PE32 on Windows) |
| `scraper/venv/` | gitignored | Python venvs hardcode absolute paths to the OS's Python interpreter |
| `database/*.db`, `*.db-shm`, `*.db-wal` | gitignored | Local DB state: each machine scrapes its own |
| `database/backups/` | gitignored | Automatic pre-migration backups of this machine's DB |
| `database/migrations/` | committed | Schema changes, applied automatically on each machine |
| `.env.local` | gitignored | Secrets |
| `src/app/api/refresh/route.ts` | committed | Detects `process.platform` and picks `venv\Scripts\python.exe` (Win) or `venv/bin/python3` (Mac), unless `SCRAPER_PYTHON` is set |

---

## Common issues

- **"No events loaded yet" + 500 on `/api/events`**: native sqlite binary is for the wrong OS. Run `npm rebuild better-sqlite3`.
- **Every refresh step fails with a red X**: either (a) the Python venv doesn't exist on this machine (or `SCRAPER_PYTHON` points somewhere wrong), or (b) the dev server is running an old cached version of the route; restart `npm run dev`. The navbar's LAST SYNC turns red when the latest run failed; click it to open a panel with each scraper's status.
- **AI analysis step shows SKIPPED · NO API KEY**: `ANTHROPIC_API_KEY` is not in `.env.local` (or the shell). Add it and restart `npm run dev`.
- **AI analysis step fails alone**: check the dev server console. A Claude refusal or a cut-off reply counts as a failure for that fight and keeps its previous analysis. A suggested bet with an unsupported `bet_type` is dropped quietly (logged only with `SCRAPER_LOG_LEVEL=DEBUG`).
- **Upcoming demo events are gone or show as past**: the demo dates are relative to the day you seeded. Run `python3 scraper/seed_demo.py --reset`.
- **A route 500s with `require is not defined` in `npm run dev`** (seen with Turbopack right after new pages were added): Turbopack is serving a stale dev bundle for it. Re-save the affected file (the page or route) so it rebuilds, or stop and restart `npm run dev`.
- **`npm test` fails in global setup**: `python3` is not on your PATH (see "Running the tests"), or the Node version is older than 22.12.
- **`npm error ENOENT ... package.json` on Windows**: you're running `npm run dev` from the wrong folder. `cd` into `UFC Betting Centre/` first.
