# Setup / Boot Instructions

Cross-platform project (Mac + Windows). Code is shared via git; platform-specific build artifacts (`node_modules/`, `scraper/venv/`, native `.node` binaries, SQLite WAL files) are gitignored and must be set up locally on each machine.

---

## First-time setup on a new machine

### Mac

```bash
# 1. Pull latest
git pull

# 2. Node deps (compiles better-sqlite3 native binary for this OS)
npm install

# 3. Python venv
python3 -m venv scraper/venv
scraper/venv/bin/pip install -r scraper/requirements.txt

# 4. Env file (only needed once — copy from example and fill in your key)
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
scraper\venv\Scripts\pip install -r scraper\requirements.txt
Copy-Item .env.local.example .env.local   # then edit and add ANTHROPIC_API_KEY
npm run dev
```

---

## Demo data (offline, no scraping)

If the scraper sites are unreachable (sandbox, CI, no network) or you just want the UI populated, seed fictional demo data instead:

```bash
python3 scraper/seed_demo.py           # creates database/ufc.db if needed and seeds it
python3 scraper/seed_demo.py --reset   # delete existing demo rows, then seed fresh
python3 scraper/seed_demo.py --remove  # delete demo rows only
```

Stdlib only, so no venv is needed. It adds 3 upcoming and 2 recently completed events (all named `Demo ...`), invented fighters with full stats, AI picks, recommended bets, critic picks, social posts, and results for the completed events (so accuracy and parlay grading have data). Nothing in it is real fight data. Event dates are relative to today, so rerun with `--reset` when the upcoming events slip into the past. The script prints the event, fight and fighter ids to use in URLs.

---

## Switching between Mac and Windows (already set up before)

Each OS needs its own native `better-sqlite3` binary. After pulling new code on the OS you're switching back to:

```bash
# Mac OR Windows — same command
npm rebuild better-sqlite3
npm run dev
```

If you ever see a runtime error like `Could not locate the bindings file` or `/api/events` returns 500 immediately after switching machines, that's the symptom — `npm rebuild better-sqlite3` fixes it.

### Mac-only: `Permission denied` on `node_modules/.bin/next`

If `npm run dev` fails immediately with `sh: .../node_modules/.bin/next: Permission denied` after switching back to Mac, the Unix shims in `node_modules/.bin/` lost their executable bit (Windows checkouts strip it). Restore it:

```bash
chmod +x node_modules/.bin/*
```

Same fix applies to any other shim hitting the same error (e.g. `eslint`, `tsc`).

### Mac-only: Turbopack cache panics → some routes 500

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

Doing all three (rebuild → chmod → rm .next → dev) is a safe one-shot reset after any Mac↔Windows switch.

---

## What lives where (and why it doesn't conflict cross-platform)

| Path | Status | Reason |
|---|---|---|
| `node_modules/` | gitignored | Different OS = different native binaries (`better_sqlite3.node` is Mach-O on Mac, PE32 on Windows) |
| `scraper/venv/` | gitignored | Python venvs hardcode absolute paths to the OS's Python interpreter |
| `database/*.db`, `*.db-shm`, `*.db-wal` | gitignored | Local DB state — each machine scrapes its own |
| `.env.local` | gitignored | Secrets |
| `src/app/api/refresh/route.ts` | committed | Detects `process.platform` and picks `venv\Scripts\python.exe` (Win) or `venv/bin/python3` (Mac) |

---

## Common issues

- **"No events loaded yet" + 500 on `/api/events`** → Native sqlite binary is for the wrong OS. Run `npm rebuild better-sqlite3`.
- **All four refresh steps fail with red X** → Either (a) Python venv doesn't exist on this machine, or (b) dev server is running an old cached version of the route — restart `npm run dev`.
- **AI analysis step fails alone** → Either `ANTHROPIC_API_KEY` not in `.env.local`, or Claude returned a `bet_type` outside the DB's CHECK constraint. The script now skips invalid bet types instead of crashing — check the dev server console for `Skipping unsupported bet_type ...` lines.
- **`npm error ENOENT ... package.json` on Windows** → You're running `npm run dev` from the wrong folder. `cd` into `UFC Betting Centre/` first.
