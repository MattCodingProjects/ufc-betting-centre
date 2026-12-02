# UFC Betting Centre: feature expansion plan (iterations 1 to 3)

Written 2026-12-02 during the autonomous run. Scope: deepen what already exists. Everything works offline with the demo seed, needs no Anthropic key and adds no new external data source. Progress is tracked in `docs/superpowers/progress/autonomous-run-2026-12-02.md`.

---

## 0. Findings that shape the plan (beyond the backlog)

1. Navbar "LAST SYNC" shows the current UTC clock, not the last refresh time (`src/components/Navbar.tsx:11-21`).
2. Date-only strings are parsed as UTC (`new Date("2026-12-12")`), so `toLocaleDateString` shows the previous day for users west of UTC (EventHero, EventRow, event page, fighters page, critics page).
3. `TaleOfTheTape.parseNumeric` takes only the first number, so 6'2" vs 6'0" compares 6 vs 6 (`src/components/TaleOfTheTape.tsx:22-28`).
4. Fighter profile was never migrated to the brutalist style (`.card` class that no longer exists, `rounded-full` photo, `router.back()`).
5. Without an API key `analyze.py` exits 0, so Refresh says "All data updated successfully!" although AI analysis was skipped.
6. Fight API ignores `eventId`; `/events/2/fights/1` renders fight 1 under the wrong event.
7. `/api/refresh` has no concurrency guard; two tabs run scrapers concurrently against one SQLite file.
8. Results are only captured while an event is still on the ufc.com listing. `events.source_url` makes a "results pass" over recent past events possible.
9. `common.ensure_columns` adds `events.source_url` in Python only; fold into one shared migration mechanism (1D).
10. New tables keyed by fight must be added to `FIGHT_DEPENDENTS` in `scraper/scrape_events.py`, or pruned fights leave orphans.
11. Past events are unreachable from the UI (no `/events` index; breadcrumbs point to `/`).
12. Parlay builder accepts contradictory legs and treats same-fight legs as independent; draws and no contests stay PENDING forever.
13. `scrape_critics.parse_betmma_tips` reads handicapper decimal odds but collapses them into `confidence`; it is the only market price source reachable, so store it.

---

## 1. Feasibility

| Idea | Verdict | Notes |
|---|---|---|
| Odds / line tracking | Feasible | Manual entry (timestamped, gives line history) plus BetMMA handicapper prices. Demo seed supplies history. No live sportsbook feed. |
| Implied vs AI probability (edge) | Feasible | Proportional de-vig when both moneyline sides are priced. |
| Bankroll / Kelly | Feasible with caveat | Needs a price. AI confidences are uncalibrated (0.51 to 0.95), so default quarter Kelly, 5% cap, show calibration next to the stake. |
| Per-critic leaderboard | Feasible now | Seed has 20 resolved fights with critic picks. ROI where `odds_decimal` known. |
| Fighter comparison | Feasible | Fix height parsing; add age, record, win %, advantages count; compare page. |
| Event archive | Feasible | `fights.winner_id` exists; method/round/time need a migration. |
| Fighter search / filter | Feasible | Only fighters in the DB; label "IN DATABASE". |
| Data freshness | Feasible | New `scraper_runs` table written by `RunStats.finish()`. |
| API input validation | Feasible, cheap | Shared `src/lib/api.ts`. |
| Caching headers | Low value | Single-user localhost app; `Cache-Control: no-store` via helper, no ETags. |
| TS test setup | Worth it | Vitest (handles `@/` alias). npm registry reachable. |
| Playwright | Available | Global `playwright` via `require('playwright')` in a `.cjs` script; browsers at `/opt/pw-browsers`. Do not add `@playwright/test`. |

---

## 2. Migration mechanism (shared by TS and Python)

`src/lib/db.ts`, `common.get_db()` and `seed_demo.connect()` all run `schema.sql` on startup. `ALTER TABLE ADD COLUMN` is not idempotent and SQLite cannot alter CHECK constraints.

- `schema.sql` is the frozen baseline. Never edit an existing `CREATE TABLE`. Only addition: `CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')));`
- Migrations live in `database/migrations/NNNN_slug.sql`: plain statements each ending in `;` at end of line, no triggers, no `BEGIN ... END`. Allowed: `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN`, `UPDATE` backfills.
- Two runners with identical behaviour: TS `src/lib/migrate.ts` (called from `getDb()` after `schema.sql`), Python `scraper/migrate.py` (stdlib only, called from `common.get_db()` and `seed_demo.connect()`, replaces `ensure_columns`).
- Runner algorithm:
  1. List files, sorted lexicographically.
  2. `BEGIN IMMEDIATE` (serialises the Next server and a scraper starting together).
  3. Read applied ids.
  4. If any pending and the DB already has rows, back up first with `VACUUM INTO 'database/backups/ufc-<utc-ts>-pre-<id>.db'`. (Note: `VACUUM INTO` cannot run inside a transaction; take the backup before `BEGIN IMMEDIATE`, then re-check pending under the lock.)
  5. Apply each pending file statement by statement. Before `ALTER TABLE t ADD COLUMN c`, check `PRAGMA table_info(t)` and skip if `c` exists.
  6. `INSERT` the id into `schema_migrations`.
  7. `COMMIT`. On error `ROLLBACK` and throw.
- Statement splitting: Python accumulates lines with `sqlite3.complete_statement`; TS splits on `;` outside quotes. Parity test runs the same files through both.
- `.gitignore`: add `database/backups/`.

Pre-assigned migrations:

```sql
-- 0001_events_source_url.sql  (absorbs common.ensure_columns)
ALTER TABLE events ADD COLUMN source_url TEXT;

-- 0002_scraper_runs.sql
CREATE TABLE IF NOT EXISTS scraper_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scraper TEXT NOT NULL,                       -- events | fighters | social | critics | analyze
  origin TEXT NOT NULL DEFAULT 'script',       -- script | refresh | demo
  status TEXT NOT NULL CHECK (status IN ('success','partial','failed','skipped')),
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL DEFAULT (datetime('now')),
  inserted INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0,
  unchanged INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  message TEXT
);
CREATE INDEX IF NOT EXISTS idx_scraper_runs_scraper ON scraper_runs(scraper, id);

-- 0003_odds.sql
CREATE TABLE IF NOT EXISTS odds_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fight_id INTEGER NOT NULL REFERENCES fights(id),
  market TEXT NOT NULL CHECK (market IN ('moneyline','method','rounds','other')),
  selection TEXT NOT NULL,          -- 'ml:<fighter_id>' or 'bet:<normalized pick text>'
  fighter_id INTEGER REFERENCES fighters(id),
  label TEXT NOT NULL,
  odds_decimal REAL NOT NULL CHECK (odds_decimal > 1.0 AND odds_decimal <= 1001),
  source TEXT NOT NULL CHECK (source IN ('manual','betmma','demo')),
  book TEXT,
  captured_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_odds_fight_sel ON odds_snapshots(fight_id, selection, captured_at);
ALTER TABLE predictions ADD COLUMN odds_decimal REAL;
CREATE INDEX IF NOT EXISTS idx_predictions_source ON predictions(source_type, source_name);

-- 0004_fight_results.sql
ALTER TABLE fights ADD COLUMN result_method TEXT;   -- KO/TKO | Submission | Decision | DQ | Draw | No Contest
ALTER TABLE fights ADD COLUMN result_round INTEGER;
ALTER TABLE fights ADD COLUMN result_time TEXT;     -- m:ss within the round
ALTER TABLE fights ADD COLUMN result_detail TEXT;
CREATE INDEX IF NOT EXISTS idx_events_date ON events(date);

-- 0005_bets.sql  (iteration 3 stretch only, authored by 3D)
```

Selection key normalisation (TS and Python must match): lowercase, trim, collapse whitespace, strip trailing `.!`, prefix `bet:`. Shared vectors in `scraper/tests/fixtures/selection_normalization.json` (created by 1F, read by pytest and vitest).

---

## 3. Ground rules for agents sharing one working tree

- Start a batch only when `git status` is clean. Re-read every owned file at task start.
- File ownership is exclusive within a batch (tables below). `package.json` / `package-lock.json` owned only by 1E. `src/lib/types.ts` owned only by 1D; later batches put types in route-local interfaces or new files.
- Commits: `git commit -m ... -- <own files>` (new files: `git add <file>` first). Never `git add -A`, `stash`, `reset`, `checkout -- .`, or repo-wide formatters. Commit small and often.
- Dev server: only the orchestrator runs it (port 3000). Agents use it via curl or Playwright and never start a second `next dev` in this checkout. Restarted at batch boundaries.
- Shared DB: only the orchestrator runs `python3 scraper/seed_demo.py --reset`, at batch boundaries. Agents needing a pristine DB use `UFC_DB_PATH=<scratch>/x.db`.
- Build: `npm run build` only at integration. Agents run `npx tsc --noEmit`, `npm run lint`, `npm test` (once it exists) and `scraper/venv/bin/python -m pytest scraper -q`, fixing only errors in their own files.
- Design: existing tokens only (`ufc-*` colours, `font-display` / `font-mono` / `font-body`, `text-label-*`, `text-display-*`, `SectionRule`, `Skeleton` / `EmptyState` / `ErrorState`). No rounded corners, no new colours.
- Stable demo ids: event 1 upcoming (fights 1 to 12, main event fight 1), event 2 upcoming (13 to 22), event 3 upcoming unanalysed (23 to 30), events 4 and 5 past (31 to 40, 41 to 50). Fighter 17 has 2 past and 2 upcoming bouts. 1F must keep these ids identical.
- No em dashes in anything written.

---

## 4. Iteration 1, Batch 1 (backlog plus foundations, 6 parallel agents)

| Item | Owns |
|---|---|
| 1A | `src/app/api/events/[eventId]/fights/[fightId]/route.ts`, `src/app/events/[eventId]/fights/[fightId]/page.tsx` |
| 1B | `src/app/page.tsx`, `src/app/api/refresh/route.ts`, `src/components/{CountdownTimer,SocialFeed,EventHero,EventRow}.tsx`, `src/lib/dates.ts` (new), date/header lines of `src/app/events/[eventId]/page.tsx` |
| 1C | `src/app/api/fighters/[fighterId]/route.ts`, `src/app/fighters/[fighterId]/page.tsx` |
| 1D | `database/schema.sql`, `database/migrations/*`, `src/lib/db.ts`, `src/lib/migrate.ts`, `src/lib/types.ts`, `scraper/migrate.py`, `scraper/common.py`, `scraper/scrape_events.py` (FIGHT_DEPENDENTS line only), `scraper/tests/test_migrations.py`, `.gitignore` |
| 1E | `package.json`, `package-lock.json`, `vitest.config.ts`, `tests/**`, `src/lib/api.ts`, `src/lib/*.test.ts`, `e2e/smoke.cjs`, `src/app/api/events/[eventId]/route.ts` and `src/app/api/predictions/[eventId]/route.ts` (validation only) |
| 1F | `scraper/seed_demo.py`, `scraper/demo_extras/**`, `scraper/tests/test_seed_demo.py`, `scraper/tests/fixtures/selection_normalization.json` |

Sequencing: 1D commits migrations, `migrate.py` and `UFC_DB_PATH` support first; 1F and 1E build on them. 1E commits `src/lib/api.ts` first; 1A and 1C adopt it once it exists (inline integer check until then).

### 1A. Fight detail correctness (backlog 1, 2, 3) (S)
- API: join and return `event {id, name, date, venue}`; return `boutLabel` (`MAIN EVENT` when `bout_order = MAX(bout_order)` for the event, `CO-MAIN` for the next, else `MAIN CARD` / `PRELIM`); order predictions by `source_type ASC, (reasoning IS NULL) ASC, confidence DESC, created_at DESC, id DESC`; 400 for non-integer ids; 404 when `fight.event_id != eventId`.
- UI: select the AI winner row explicitly (highest confidence); breadcrumb uses `event.name`; critic consensus shows `SPLIT` on ties.
- Verify: `/api/events/1/fights/1` returns event name and boutLabel MAIN EVENT; `/api/events/2/fights/1` 404; `/api/events/1/fights/abc` 400; breadcrumb on `/events/1/fights/1`; equal timestamps on AI rows still show the PICK box.

### 1B. Home refresh, countdown, social handle, timezone-safe dates (backlog 4, 5, 6; findings 2, 7) (M)
- `/api/refresh` first SSE event `{type:"plan", steps:[{key,name}]}` with keys `events, fighters, social, critics, analyze`; module-level lock returns 409 `{error:"Refresh already running"}`; cap SSE error tail at 2 KB.
- New `src/lib/dates.ts`: `parseEventDate` (local midnight), `formatEventDate`, `eventDayState(date, now)` returning `upcoming | today | past`.
- UI: steps and totals from the plan event; 409 shows "A REFRESH IS ALREADY RUNNING"; CountdownTimer D/H before, `FIGHT NIGHT` (red) on the day, `COMPLETED` (gray) after; event header label `STATUS` when not upcoming; SocialFeed `u/<author>` for Reddit; EventHero, EventRow and event page use `formatEventDate`.
- Verify: Playwright `timezoneId: 'America/Los_Angeles'` hero date equals DB date; `/events/4` shows COMPLETED; refresh lists 5 steps; two concurrent POSTs give 409; fight page shows `u/`.

### 1C. Fighter profile: history with results, streak, brutalist restyle (backlog 7; finding 4) (M)
- API returns `{fighter, upcoming[], history[], streak:{type,count}|null}` (drop `recentFights`):
  ```sql
  SELECT f.id AS fight_id, f.event_id, e.name AS event_name, e.date, f.weight_class, f.winner_id,
    CASE WHEN f.fighter_a_id = :id THEN f.fighter_b_id ELSE f.fighter_a_id END AS opponent_id,
    CASE WHEN f.fighter_a_id = :id THEN fb.name ELSE fa.name END AS opponent_name,
    (SELECT p.picked_fighter_id FROM predictions p WHERE p.fight_id = f.id AND p.source_type = 'ai'
      ORDER BY p.confidence DESC, p.id DESC LIMIT 1) AS ai_pick_id
  FROM fights f JOIN events e ON e.id = f.event_id
  JOIN fighters fa ON fa.id = f.fighter_a_id JOIN fighters fb ON fb.id = f.fighter_b_id
  WHERE :id IN (f.fighter_a_id, f.fighter_b_id)
  ORDER BY e.date DESC, f.bout_order DESC
  ```
  Upcoming = `date >= today - 1` and no winner. Result W / L / PENDING. 400 / 404 via api helper.
- UI: square colour photo, `font-display text-display-lg` name, mono labels, streak chip (`W2`); SectionRules UPCOMING, FIGHT HISTORY (IN DATABASE), PHYSICAL, PERFORMANCE; EventRow-like rows with teal W / red L chip, linked opponent and event, AI check or cross; `← FIGHTERS` breadcrumb replaces `router.back`.
- Verify: `/api/fighters/17` gives 2 upcoming and 2 history; `abc` 400; `9999` 404; no overflow at 375 and 1280; no `.card` elements.

### 1D. Shared migration runner and the iteration 2 schema (M)
- Mechanism in section 2, migrations 0001 to 0004, types for new columns and tables.
- `db.ts` reads `process.env.UFC_DB_PATH`, exports `closeDb()`, calls `runMigrations`. `common.get_db()` calls `apply_migrations`; remove `ensure_columns`. Append `"odds_snapshots"` to `FIGHT_DEPENDENTS`. Add `ScraperRun`, `OddsSnapshot` and result fields to `types.ts`.
- Verify (pytest): fresh DB applies everything; second run no-op; DB with `source_url` from `ensure_columns` records 0001 without error; baseline-only DB upgrades with data preserved and backup written; broken migration rolls back with no `schema_migrations` row. TS side: restart dev server, `curl /api/events`, read `schema_migrations`.
- Risk: medium (startup path of both apps).

### 1E. TS test harness, API helper, smoke script (M)
- vitest (pinned), scripts `test`, `test:watch`, `typecheck`. `vitest.config.ts`: node env, `pool: 'forks'`, alias `@` to `src`, `test.env.UFC_DB_PATH` temp file. `tests/setup/global-setup.ts` builds the DB by running `python3 scraper/seed_demo.py` with that path. `tests/helpers/db.ts` copies the seeded DB per test file, calls `closeDb()`, dynamically imports route modules after setting env. `tests/helpers/route.ts` calls a handler with `new NextRequest(url)` and `{params: Promise.resolve(p)}`.
- `src/lib/api.ts`: `parseId`, `jsonOk(data)` (sets `Cache-Control: no-store`), `jsonError(status, msg)`, `intParam`, `enumParam`, `readJsonBody(req, {maxBytes})`, `requireSameOrigin(req)`.
- Adopt in `events/[eventId]` and `predictions/[eventId]`.
- Tests: `/api/events` sorted and current only; `/api/events/999` 404, `abc` 400; `/api/accuracy` matches raw SQL recount; parlay options include inverse markets.
- `e2e/smoke.cjs`: visits `/`, `/events/1`, `/events/1/fights/1`, `/fighters`, `/fighters/17`, `/critics`, `/parlay` at 375, 768, 1280 in America/Los_Angeles; fails on console errors or overflow; screenshots to a directory argument outside the repo.

### 1F. Demo seed extras: odds, results, scraper runs (M)
- `seed_demo.connect()` applies migrations via `scraper/migrate.py`. Extras auto-discovered from `scraper/demo_extras/*.py` (each exposes `apply(db, ctx)`), each with its own `random.Random(SEED + k)`. `remove_demo` also deletes demo `odds_snapshots` and `scraper_runs WHERE origin='demo'`.
- `odds.py`: moneyline snapshots both sides of every analysed fight at open (5 days before), mid (2 days), current (2 hours), market prob = AI prob + Gaussian noise (sd 0.07), clamped, 4.5% overround, source `demo`, book `DemoBook`; one snapshot per recommended bet; `predictions.odds_decimal = round(1/confidence, 2)` for `BetDemo:` critics.
- `results.py`: past fights get method consistent with winner (60% match AI method when AI right); decisions R3 (R5 main) 5:00; finishes R1 to R3 random time; detail string.
- `scraper_runs.py`: events success 2h ago, fighters partial 26h ago, social success 3h ago, critics failed 5h ago ("betmma: HTTP 503"), analyze skipped 2h ago ("ANTHROPIC_API_KEY not set"), plus an older success row each.
- Verify: extra tables populated; event 1 fight ids and AI picks unchanged; two `--reset` runs identical.

Batch 1 exit (orchestrator): pytest, vitest, tsc, lint, build, smoke; reseed; restart dev server; update progress log.

---

## 5. Iteration 2, Batch 2 (value features, 6 parallel agents plus integration)

| Item | Owns |
|---|---|
| 2A | `src/lib/odds.ts`, `src/lib/useBankroll.ts`, `src/app/api/odds/route.ts`, fight API route plus fight page, `src/components/{ValuePanel,OddsInput,LineSparkline,BankrollSettings,RecommendedBet}.tsx`, tests |
| 2B | `src/app/api/critics/leaderboard/route.ts`, `src/app/api/predictions/[eventId]/route.ts`, `src/app/critics/page.tsx`, `src/components/CriticLeaderboard.tsx`, tests |
| 2C | `src/app/api/accuracy/route.ts`, `src/lib/accuracy.ts`, `src/components/{PredictionAccuracy,CalibrationChart}.tsx`, `src/app/accuracy/page.tsx`, tests |
| 2D | `src/app/events/page.tsx`, `src/app/api/events/archive/route.ts`, `src/app/api/events/[eventId]/route.ts`, `src/app/events/[eventId]/page.tsx`, `src/components/{FightRow,EventRow}.tsx`, tests |
| 2E | `scraper/common.py`, `scraper/analyze.py`, `scraper/tests/conftest.py`, `scraper/tests/test_run_recording.py`, `src/app/api/status/route.ts`, `src/app/api/refresh/route.ts`, `src/components/{Navbar,FreshnessStrip}.tsx`, `src/app/page.tsx`, `src/lib/freshness.ts`, tests |
| 2F | `scraper/scrape_{critics,events,social,fighters}.py`, `scraper/config.py`, `scraper/requirements.txt`, `scraper/README.md`, matching tests and fixtures |

2C commits `src/lib/accuracy.ts` early (one-AI-pick-per-fight SQL fragment and scoring helpers); 2D imports it.

### 2A. Odds entry, edge and Kelly stake on the fight page (L)
- `src/lib/odds.ts` (pure, tested): `americanToDecimal`, `decimalToAmerican`, `parseOddsInput` (+150, -200, 2.5), `impliedProb`, `devig2(dA, dB)`, `edge = pModel - pFair`, `ev = pModel*d - 1`, `kelly(p, d) = max(0, (p*d - 1)/(d - 1))`, `stake(bankroll, k, fraction=0.25, cap=0.05)`, `normalizeSelection`.
- `useBankroll`: localStorage `ufc-bc-bankroll` `{bankroll, kellyFraction, maxStakePct, oddsFormat}`.
- `GET /api/odds?fightId=` returns `{moneyline:{[fighterId]:{open,current,history[]}}, bets:{[selection]:{current,history[]}}}`. `POST /api/odds` `{fightId, market, fighterId?, selection?, label?, odds, book?}`: JSON, same origin, body 2 KB max, fight exists, fighter belongs to it, odds 1.01 to 1001, inserts `source='manual'`, 201. `DELETE /api/odds?id=` manual rows only.
- UI: `VALUE` SectionRule (gold) after AI PREDICTION, meta `MODEL vs MARKET · ¼ KELLY · BANKROLL $1,000 · EDIT`. Per fighter: MODEL %, MARKET FAIR % ("VIG NOT REMOVED" if one side), EDGE pts (teal >= +2, gray within 2, red <= -2), PRICE with source and age, EV per $100, STAKE or `NO BET`, inline SVG sparkline, `OPEN +150 → NOW +130`, ENTER LINE input. RecommendedBet cards get ADD PRICE then edge and stake. Caption "MODEL PROBABILITIES ARE UNCALIBRATED. SEE ACCURACY."
- Verify: vitest conversions (+150 = 2.50, -200 = 1.50), `devig2(1.91,1.91) = 0.5`, `kelly(0.6, 2.0) = 0.2`, selection vectors, POST validation; Playwright on `/events/1/fights/1`.

### 2B. Critic leaderboard and past-event matrix (M)
- `GET /api/critics/leaderboard?minPicks=3&since=YYYY-MM-DD`:
  ```sql
  WITH picks AS (
    SELECT p.source_name, p.fight_id, p.picked_fighter_id, p.odds_decimal
    FROM predictions p
    WHERE p.source_type = 'critic'
      AND p.id IN (SELECT MAX(id) FROM predictions WHERE source_type = 'critic' GROUP BY source_name, fight_id))
  SELECT k.source_name, COUNT(*) AS picks,
    SUM(k.picked_fighter_id = f.winner_id) AS correct,
    SUM(k.odds_decimal IS NOT NULL) AS priced,
    SUM(CASE WHEN k.odds_decimal IS NULL THEN 0
             WHEN k.picked_fighter_id = f.winner_id THEN k.odds_decimal - 1 ELSE -1 END) AS units,
    MAX(e.date) AS last_pick
  FROM picks k JOIN fights f ON f.id = k.fight_id JOIN events e ON e.id = f.event_id
  WHERE f.winner_id IS NOT NULL AND (:since IS NULL OR e.date >= :since)
  GROUP BY k.source_name HAVING COUNT(*) >= :minPicks
  ```
  Plus AI row and CONSENSUS row (majority per fight, ties excluded); rank by Wilson lower bound; last-10 form string. `/api/predictions/[eventId]` adds event meta, `winner_id`, `result_method`.
- UI: tabs `MATRIX | LEADERBOARD` (`?view=`), `?event=ID` deep link, past matrices show teal winner and check or cross per cell, critic header hit-rate badge, leaderboard columns (rank, critic, group, picks, W-L, hit %, Wilson bar, units, form dots), AI and CONSENSUS rows gold-bordered, small-sample caption, fix event-switch race (AbortController plus request token).

### 2C. Accuracy breakdown and calibration (M)
- `/api/accuracy?detail=1` adds `brier`, `logLoss`, calibration buckets `[.5,.55) [.55,.6) [.6,.65) [.65,.7) [.7,.8) [.8,1]` with `{n, predicted_avg, hit_rate}`, `byCardPosition`, `byWeightClass`, `method {n, correct}`, `baselines {coinflipBrier: 0.25, criticConsensus, marketFavourite}`, `byEvent[]`. Helpers in `src/lib/accuracy.ts`.
- UI: `/accuracy` page with hero numbers, inline SVG calibration chart (diagonal reference, n labels; load the dataviz skill first), tables linking to events. Home PredictionAccuracy reserves space with a Skeleton (fixes layout shift), shows Brier, `BREAKDOWN →` link.

### 2D. Event archive and results on the fight card (M)
- `GET /api/events/archive?limit=20&offset=0`:
  ```sql
  SELECT e.id, e.name, e.date, e.venue, e.location, COUNT(f.id) AS fight_count,
    SUM(f.winner_id IS NOT NULL OR f.result_method IN ('Draw','No Contest')) AS resolved_count
  FROM events e LEFT JOIN fights f ON f.event_id = e.id
  WHERE e.date < date('now','-1 day')
  GROUP BY e.id ORDER BY e.date DESC LIMIT ? OFFSET ?
  ```
  Plus main-event result and AI correct/total per event. `/api/events/[eventId]` adds `ai_pick_id`, result columns, `{isPast, aiCorrect, aiTotal}`.
- UI: `/events` archive (month SectionRules, EventRow past variant, AI tally chip, LOAD MORE). Past event pages: `RESULTS · AI 7/10` header, FightRow optional `winnerSide`, `resultLabel`, `aiCorrect` props, `VIEW CRITICS →`, breadcrumb to `/events`. Upcoming rendering unchanged (screenshot comparison).

### 2E. Data freshness and run status (M)
- Python: `RunStats` gains `started_at`, `skip_reason`; `finish()` calls best-effort `record_run()` (own connection, try/except, never changes exit code). Status: fatal or total failure `failed`; any failure `partial`; skip with nothing done `skipped`; else `success`. `analyze.py` sets `skip_reason` with no key or no fights. `conftest.py` sets `UFC_RECORD_RUNS=0`.
- `GET /api/status`: latest run per scraper, `last_success_at`, entity timestamps, staleness thresholds (events 24h, fighters 7d, social 12h, critics 24h, analyze 24h). `src/lib/freshness.ts` parses SQLite `datetime('now')` strings as UTC.
- `/api/refresh` records `failed` with `origin='refresh'` when Python cannot be spawned; `step_complete` includes recorded status.
- UI: Navbar `LAST SYNC · 2H AGO` (teal fresh, gold stale, red failed, `NEVER SYNCED`), per-scraper tooltip, refresh every 60 s and on `ufc-bc:refreshed`; home `FreshnessStrip`; refresh panel `SKIPPED · NO API KEY` in gold.

### 2F. Scraper follow-ups that work offline (M)
- scrape_critics: store handicapper `odds_decimal`; one `odds_snapshots` row per fight side (median price, `source='betmma'`, `selection='ml:<id>'`, skip if within 0.01 of the last); tighten `match_fighter` (whole-token surname match).
- scrape_events: parse result method, round, time (synthetic fixture marked unverified); never clear a known result; results pass for up to 3 events from the last 4 days with `source_url` and unresolved fights.
- scrape_fighters: re-fetch next-event fighters whose stats are older than `FIGHTER_STATS_MAX_AGE_DAYS` (default 14).
- scrape_social: `REDDIT_USER_AGENT` env with descriptive default.
- requirements.txt: drop `praw`. Update README.

### 2Z. Integration
Navbar links (PAST, ACCURACY), home `PAST EVENTS →`; replace the create-next-app README with a real one; update SETUP.md; full suite, build, smoke in two timezones; reseed; restart; progress log.

---

## 6. Iteration 3, Batch 3

| Item | Owns |
|---|---|
| 3A | `src/app/parlay/page.tsx`, `src/app/api/parlay/{options,results}/route.ts`, `src/lib/parlay.ts`, tests |
| 3B | `src/app/api/fighters/search/route.ts`, `src/app/fighters/page.tsx`, `src/app/fighters/compare/page.tsx`, `src/components/{TaleOfTheTape,FighterHead2Head}.tsx`, `src/app/fighters/[fighterId]/page.tsx`, `src/app/api/fighters/[fighterId]/route.ts`, tests |
| 3C | `src/app/api/events/[eventId]/route.ts`, `src/components/{FightRow,EventHero,ValueBoard}.tsx`, `src/app/api/value/route.ts`, `src/app/page.tsx`, tests |
| 3E | remaining routes: `events`, `fighters` (index), `refresh`, `status`, `accuracy`, `critics/leaderboard`, `predictions`, `archive`, `odds` |

- 3A Parlay with real prices, stakes and full grading (L): `src/lib/parlay.ts` (`inversePick`, `gradeLeg`, `combine`, `findConflicts`); options attach latest price; results treat Draw/NC as final. Grading: moneyline on winner, Draw/NC voids; method picks on fighter plus method; Over/Under N.5 rounds via elapsed seconds `(round-1)*300 + m:ss` vs `N.5*300`; goes the distance = Decision; unparseable = MANUAL with WON/LOST buttons. Block contradictory legs; warn on same-fight legs and disable Kelly for them; per-leg price input; payout, EV, Kelly via `useBankroll`.
- 3B Fighter search, filters and compare (M to L): `/api/fighters/search` with derived weight class and NFKD accent folding; `/fighters` debounced search synced to `?q=`, weight-class chips, scope toggle, sort; `/fighters/compare?a=&b=`; TaleOfTheTape feet/inches, AGE, RECORD, WIN %, `ADVANTAGES 6/9`; COMPARE button on profiles.
- 3C Value everywhere (M): event API latest moneyline per side via `ROW_NUMBER()`, fair prob and edge; FightRow `EDGE +6` chip; `GET /api/value?limit=5`; home `ValueBoard`; EventHero "3 VALUE SPOTS".
- 3E API hardening sweep (S to M): remaining routes adopt `src/lib/api.ts`; `/api/refresh` same origin; validation tests.
- 3D Bet ledger and P&L (L, stretch): `0005_bets.sql` with `bets` and `bet_legs`; `/api/bets` CRUD; `/ledger` with ROI, bankroll curve, CLV. Pruned fights void legs (do not add `bet_legs` to `FIGHT_DEPENDENTS`). Schedule after 3A.
- 3Z Integration: same as 2Z.

---

## 7. Deferred or not feasible offline

- Live selector verification and real fixtures (network).
- `fix_name` McGregor / de Ridder (live data plus name-key migration); winner corner check.
- Batch API for analyze.py and AI fighting style summary (need a key).
- Real sportsbook odds feed, X/Twitter posts (no reachable source).
- Scheduled auto-refresh (1B refresh lock is the prerequisite).
- Owner design calls: FightRow green vs teal, fighter tile hover scale.
