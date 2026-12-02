# UFC Betting Centre

A local dashboard for UFC fight cards. Python scrapers collect events, fighter
stats, community chatter and critic picks into a SQLite database; Claude
writes a pick, confidence, method and suggested bets for every fight; a
Next.js app shows it all and compares the model with the betting market.

It runs on your own machine (Mac or Windows), against your own database. It
is a research tool, not betting advice: see [Known limitations](#known-limitations).

## Features

- **Upcoming events**: the next card as a hero with countdown, the rest as a
  list, each fight with the AI's favoured side and probability. A REFRESH
  DATA button runs the five scraper steps and streams their progress
  (success, partial, failed, or skipped with a reason such as NO API KEY).
- **Fight page**: tale of the tape, the AI pick with method and reasoning,
  recommended bets, critic picks and Reddit posts for the bout.
- **Value panel** (fight page): model probability against the de-vigged
  market price per fighter, edge in percentage points, EV per $100, the
  opening and current line with a sparkline, and a suggested stake. Lines come
  from scraped BetMMA consensus prices or are entered by hand (American or
  decimal odds). Stakes use fractional Kelly (default 1/4 Kelly, capped at 5%
  of a $1,000 bankroll, all editable and kept in your browser's
  localStorage). **Kelly caveat**: Kelly sizing is only as good as the
  probability fed into it, and the AI probabilities are not calibrated, so
  treat a stake as an upper bound for a bet you would make anyway, never as a
  reason to bet.
- **Critics** (`/critics`): a pick matrix per event (past events show the
  winner and a hit or miss per cell) and a leaderboard of critics, the AI and
  the critic consensus, ranked by the 95% Wilson lower bound of their hit rate,
  with record, units won on priced picks and recent form.
- **Accuracy** (`/accuracy`): the AI's hit rate, Brier score and log loss, a
  calibration chart, breakdowns by card position, weight class, method and
  event, and baselines (coin flip, critic consensus, market favourite).
- **Past events** (`/events`): an archive of completed cards by month with the
  main event result and the AI's tally; past event pages show each result
  (winner, method, round, time) and whether the AI pick won.
- **Fighters** (`/fighters`): profiles with stats, streak and fight history
  with results.
- **Parlay builder** (`/parlay`): combine legs across fights and see the
  combined probability and price.
- **Freshness**: the navbar shows LAST SYNC with its age (teal fresh, gold
  stale, red failed; hover for each scraper), and the home page shows one chip
  per scraper. Every scraper run is recorded in `scraper_runs`.

## Tech stack

- Next.js 16 (App Router) and React 19, TypeScript, Tailwind CSS 3.4
- SQLite through `better-sqlite3` (app) and `sqlite3` (scrapers)
- Python 3.10+ scrapers with `requests` and BeautifulSoup
- Anthropic Python SDK for the AI analysis (`scraper/analyze.py`)
- Vitest for the TypeScript tests, pytest for the scrapers, Playwright for the
  browser smoke test

## Setup

Requirements: Node 22.12 or newer (Vitest 5 needs it), Python 3.10 or newer.
Full per-platform steps, including switching one checkout between Mac and
Windows, are in [SETUP.md](SETUP.md). The short version on Mac or Linux:

```bash
npm install
python3 -m venv scraper/venv
scraper/venv/bin/pip install -r scraper/requirements-dev.txt
cp .env.local.example .env.local   # then set ANTHROPIC_API_KEY
npm run dev                        # http://localhost:3000
```

## Demo data

The scraper sites may be unreachable (sandbox, CI) or you may just want a
populated UI. The offline demo seed fills every table with clearly fictional
data (events named `Demo ...`, invented fighters, picks, odds, results and
scraper runs):

```bash
python3 scraper/seed_demo.py           # seed if no demo rows exist yet
python3 scraper/seed_demo.py --reset   # delete demo rows, then seed fresh
python3 scraper/seed_demo.py --remove  # delete demo rows only
```

Stdlib only, no venv needed. Dates are relative to today, so rerun with
`--reset` when the upcoming demo events drift into the past. Useful pages
after seeding: `/events/1` (upcoming), `/events/1/fights/1` (value panel),
`/events/4` (past results), `/fighters/29`, `/accuracy`, `/critics`.

## Running tests

```bash
npm test                                     # Vitest: lib helpers and API routes
scraper/venv/bin/python -m pytest scraper -q # scrapers, fully offline
node e2e/smoke.cjs http://localhost:3000 /tmp/ufc-smoke
```

- `npm test` seeds a throwaway database in a temp directory (by running
  `scraper/seed_demo.py` with `python3`, which must be on your PATH) and gives
  each test file its own copy; `database/ufc.db` is never touched.
- The pytest suite uses fakes for HTTP and temporary databases.
- `e2e/smoke.cjs` needs a running app (it does not start one) and the
  globally installed `playwright` package. It opens every main page at 375,
  768 and 1280 px and fails on HTTP errors, console errors or horizontal
  overflow. It then runs a few home page behaviour checks with `/api/refresh`
  mocked in the browser, so no scraper runs. Screenshots go to the directory
  given, which must be outside the repository.
- Also useful: `npx tsc --noEmit` (or `npm run typecheck`), `npm run lint`
  and `npm run build`.

## Migrations and backups

`database/schema.sql` is the frozen baseline. Schema changes live in
`database/migrations/NNNN_slug.sql`, applied once each in file name order and
recorded in `schema_migrations`. They run automatically: the Next.js server
applies pending migrations when it first opens the database
(`src/lib/migrate.ts`), and so does every scraper and the demo seed
(`scraper/migrate.py`, same algorithm). Before applying anything to a
database that already holds data, the runner writes a copy to
`database/backups/<db>-<utc timestamp>-pre-<migration>.db` and keeps the
newest 5. To restore, stop the dev server, delete `database/ufc.db-wal` and
`database/ufc.db-shm` if present, and copy a backup over `database/ufc.db`. To migrate by hand: `python3 scraper/migrate.py [db_path]`.

## Environment variables

Set them in `.env.local` (read by Next.js) or in the shell that starts
`npm run dev`; the refresh route passes its environment on to the scrapers.
Scripts run by hand read only the shell environment.

| Variable | Default | Used by | Purpose |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | none | `analyze.py` | Claude API key. Without it the AI step is skipped (shown as SKIPPED · NO API KEY). |
| `UFC_AI_MODEL` | `claude-opus-5-5` | `analyze.py` | Model for the fight analysis. |
| `UFC_AI_EFFORT` | `medium` | `analyze.py` | Effort level: `low`, `medium`, `high`, `xhigh`, `max`. |
| `UFC_AI_CONCURRENCY` | `3` | `analyze.py` | Parallel Claude requests. |
| `AI_RUN_DEADLINE` | `540` | `analyze.py` | Seconds the whole AI run may take (`0` disables). |
| `UFC_DB_PATH` | `database/ufc.db` | app, scrapers, demo seed | SQLite database path. |
| `SCRAPE_DELAY` | `1` | scrapers | Minimum seconds between two requests. |
| `HTTP_CONNECT_TIMEOUT` | `10` | scrapers | Connect timeout in seconds. |
| `HTTP_READ_TIMEOUT` | `25` | scrapers | Read timeout in seconds. |
| `HTTP_MAX_RETRIES` | `3` | scrapers | Retries on 429, 5xx, timeouts and connection errors. |
| `SCRAPER_RUN_DEADLINE` | `540` | scrapers | Seconds after which a scraper makes no new request (`0` disables). The refresh route kills a step at 600 s. |
| `FIGHTER_RECHECK_DAYS` | `7` | `scrape_fighters.py` | Re-check fighters still without stats after this many days. |
| `FIGHTER_STATS_MAX_AGE_DAYS` | `14` | `scrape_fighters.py` | Re-fetch next-event fighters whose stats are older than this. |
| `REDDIT_USER_AGENT` | `script:ufc-betting-centre:v1.0 (by /u/your_reddit_username)` | `scrape_social.py` | Descriptive User-Agent Reddit asks for. Put your own Reddit username in it. |
| `SCRAPER_LOG_LEVEL` | `INFO` | scrapers | `DEBUG` also logs every request. |
| `UFC_RECORD_RUNS` | `1` | scrapers, refresh route | `0`, `false`, `no` or `off` stops recording runs in `scraper_runs` (the test suites do this). |
| `UFC_RUN_ORIGIN` | `script` | scrapers | Origin stored with each run: `script`, `refresh` or `demo`. The refresh route sets `refresh`. |
| `SCRAPER_PYTHON` | `scraper/venv/bin/python3` (`scraper\venv\Scripts\python.exe` on Windows) | refresh route | Python interpreter the refresh button runs the scrapers with. |
| `UFC_ALLOWED_HOSTS` | none | app (`/api/refresh`, `/api/odds` writes) | Comma-separated extra host names (a port is ignored) the app may be reached under for requests that change data, e.g. `ufc.lan,192.168.1.20`. `localhost`, `127.0.0.1` and `::1` are always allowed; any other Host header gets 403, which blocks DNS rebinding. |

`scraper/README.md` covers the scrapers in more depth.

## Project layout

```
src/app/                  pages (App Router) and API routes under src/app/api/
  page.tsx                upcoming events (home)
  events/                 /events archive, /events/[id], /events/[id]/fights/[id]
  accuracy/ critics/ fighters/ parlay/
  api/                    events, archive, fighters, predictions, critics/leaderboard,
                          accuracy, odds, parlay, status, refresh
src/components/           UI components (ui/ holds Skeleton, EmptyState, ErrorState)
src/lib/                  db and migration runner, odds and Kelly maths, accuracy
                          scoring, freshness, API helpers, shared types
database/schema.sql       baseline schema
database/migrations/      numbered schema migrations
database/backups/         automatic pre-migration backups (gitignored)
scraper/                  scrapers, analyze.py, migrate.py, seed_demo.py, tests/
tests/                    Vitest API tests and the seeded test database setup
e2e/smoke.cjs             Playwright smoke test against a running app
docs/                     plans, specs and progress notes
```

## Known limitations

- **Scrapers are unverified against the live sites.** Their HTML fixtures are
  synthetic, written from the parser code while ufc.com, reddit.com,
  betmma.tips and the other sources were unreachable. Run each scraper once
  with `SCRAPER_LOG_LEVEL=DEBUG` and check its summary line before trusting
  it; `scraper/README.md` lists the selectors to check first.
- **AI probabilities are uncalibrated.** They are a language model's stated
  confidence, not a fitted model. Check `/accuracy` (calibration chart and
  Brier score against the coin flip baseline) before reading anything into
  an edge, and remember that small samples say little.
- **Not betting advice.** Edges, EV and Kelly stakes are arithmetic on those
  probabilities. Bet only what you can afford to lose, where it is legal for
  you.
