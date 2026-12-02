# Scrapers

## Verifying against the live sites

The parsers have only been tested against synthetic fixtures (see "Live
selectors were NOT verified" below). `doctor.py` checks them against the real
sites in a few minutes. Run it from the repository root with the venv's
Python (`scraper\venv\Scripts\python` on Windows):

```bash
scraper/venv/bin/python scraper/doctor.py check          # add --json for a JSON report
scraper/venv/bin/python scraper/doctor.py dry-run        # add --keep to keep the copy
scraper/venv/bin/python scraper/doctor.py capture        # writes scraper/tests/fixtures/live/
```

* `check` fetches one page per source: the ufc.com events listing, the next
  event's card, a recent past card (from the listing or the database), an
  athlete page, the BetMMA future events and tips pages, the DuckDuckGo
  search for the MMA Junkie picks and the article, and a Reddit search. That
  is at most 10 requests, `SCRAPE_DELAY` apart, with 5/15 s timeouts and no
  retries; Reddit gets your `REDDIT_USER_AGENT`. Each page goes through the
  scrapers' own selectors and parsers, and every selector gets a line with
  its match count, a sample value and PASS, WARN (works but something is
  missing, for example fewer than 5 fights or no positive-ROI picks) or FAIL.
  A page that could not be reached is reported as `NETWORK` or `BLOCKED`,
  which says nothing about the selectors. Exit code 1 on any FAIL. When the
  listing itself is broken, point the other checks at pages by hand with
  `--event-url`, `--past-event-url` and `--athlete "First Last"`.
* `dry-run` copies `database/ufc.db` (or `--db PATH`; an empty schema
  database if it is missing) to a temp file with the sqlite3 backup API,
  runs `scrape_events.py`, `scrape_fighters.py`, `scrape_social.py` and
  `scrape_critics.py` against the copy (`UFC_DB_PATH` set to it,
  `UFC_RECORD_RUNS=0`) and prints each step's summary and the rows inserted,
  updated and deleted per table. The real database is only read; the run
  ends by confirming its size and SHA-256 are unchanged. `analyze.py` is not
  run (it calls the paid Claude API).
* `capture` fetches the same pages and saves trimmed copies (scripts, styles
  and comments removed, only the containers the selectors use, at most
  150 KB, parse result checked unchanged) with a header naming the URL and
  capture date. `tests/test_live_fixtures.py` runs the `check` expectations
  over them (it is skipped while the directory is empty), so commit them and
  update a parser and its test when a FAIL shows up.

Python scripts that fill `database/ufc.db` (schema in `database/schema.sql`)
for the dashboard. The app's refresh button (`POST /api/refresh`, see
`src/app/api/refresh/route.ts`) runs them in this order (the step list lives
in `steps.json`, shared with `run_all.py`; see "Scheduled runs" below) with
`scraper/venv/bin/python3` (or `SCRAPER_PYTHON`), from inside `scraper/`.
A non-zero exit code shows the step as failed; on exit 0 the step shows the
status from the script's final `UFC_RUN_RESULT` line (see "Run recording"
below):

| Step | Script | Reads | Writes |
|------|--------|-------|--------|
| 1 | `scrape_events.py` | ufc.com/events and each event page, plus the stored page of up to 3 events from the last 4 days still missing results | `events`, `fighters` (names), `fights` (card, winner, `result_method` / `result_round` / `result_time` / `result_detail`) |
| 2 | `scrape_fighters.py` | ufc.com/athlete/<slug> for the next event's fighters (new, still without stats, or with stats older than `FIGHTER_STATS_MAX_AGE_DAYS`) | `fighters` stats |
| 3 | `scrape_social.py` | reddit.com search JSON (r/MMA, r/MMAbetting) | `social_posts` |
| 4 | `scrape_critics.py` | betmma.tips, duckduckgo.com (to find the article), mmajunkie.usatoday.com | `predictions` (`source_type='critic'`, BetMMA rows with `odds_decimal`), `odds_snapshots` (BetMMA consensus moneyline) |
| 5 | `analyze.py` | the DB, plus the Claude API | `predictions` (`source_type='ai'`), `recommended_bets` |

`seed_demo.py` is separate: it fills the database with clearly fictional demo
data for offline development (`python3 scraper/seed_demo.py --reset`).

## Setup

```bash
python3 -m venv scraper/venv
scraper/venv/bin/pip install -r scraper/requirements-dev.txt   # or requirements.txt without pytest
```

The Anthropic SDK pinned here (2.x) needs Python 3.10 or newer. Reddit is
read through its public JSON endpoints with `requests`; no Reddit SDK (PRAW)
or API credentials are needed.

### Reddit User-Agent (set this before running `scrape_social.py` live)

Reddit asks every API client for a unique, descriptive User-Agent in the form
`<platform>:<app id>:<version> (by /u/<reddit username>)` and throttles or
blocks generic ones. The default is

```
script:ufc-betting-centre:v1.0 (by /u/your_reddit_username)
```

where `your_reddit_username` is a placeholder, not a real account. Set your
own before running the scraper against reddit.com, for example in the
environment the dashboard is started from (the refresh route passes its
environment on to the scrapers):

```bash
export REDDIT_USER_AGENT="script:ufc-betting-centre:v1.0 (by /u/<your username>)"
```

An empty or blank value falls back to the default.

## Running a scraper by hand

```bash
cd scraper
venv/bin/python3 scrape_events.py
venv/bin/python3 analyze.py        # needs ANTHROPIC_API_KEY, otherwise it logs a warning and exits 0
```

Each script logs to stdout in one format
(`2026-12-02 17:52:29 INFO    scraper.events: ...`) and ends with a summary line
such as `events summary: inserted=2 updated=0 unchanged=5 skipped=0 failed=1`.

Exit codes: a script exits 1 only on total failure (the first page could not be
fetched, or every item it tried failed). One bad event, fight, fighter, post or
critic page is logged and skipped; the rest of the run continues.

### Run recording and the `UFC_RUN_RESULT` line

At the end of every run (`RunStats.finish` in `common.py`) a script records
one row in the `scraper_runs` table (migration
`database/migrations/0002_scraper_runs.sql`) with the scraper name, origin,
status, start and finish times, the summary counters and a short message.
The status is:

* `failed`: a fatal error, or every item tried failed (exit code 1);
* `partial`: some items failed;
* `skipped`: the run deliberately did nothing, for example `analyze.py`
  without `ANTHROPIC_API_KEY` or with no fights to analyse (exit code 0);
* `success`: everything else.

Recording is best-effort: it uses its own short-lived connection, and a
missing table or a locked or read-only database only logs a warning. It never
changes the exit code. `GET /api/status` and the navbar's LAST SYNC indicator
read these rows. If Python cannot be started at all, or a script crashes or
is killed before it records, the refresh route records a `failed` row for it
instead. When a script's result line says `"recorded": false` (its own insert
failed), the refresh route records the row itself with that line's status,
message and counts.

The last line a script prints on stdout is one machine-readable line:

```
UFC_RUN_RESULT {"scraper": "analyze", "status": "skipped", "exit_code": 0, "skip_reason": "ANTHROPIC_API_KEY not set", "message": "ANTHROPIC_API_KEY not set", "recorded": true, "counts": {"inserted": 0, "updated": 0, "unchanged": 0, "skipped": 0, "failed": 0}}
```

`skip_reason` is set only when the status is `skipped`; `recorded` says
whether the `scraper_runs` row was written; `counts` carries the summary
counters. The refresh route reads the last
such line (`parseRunResult` in `src/lib/freshness.ts`) to show each step as
success, partial or skipped (for example `SKIPPED · NO API KEY`) and leaves
the line out of the error text it displays. Keep the prefix and field names
in step with that parser.

Two environment variables control recording:

* `UFC_RECORD_RUNS`: `0`, `false`, `no` or `off` turns recording off (the
  `UFC_RUN_RESULT` line is still printed, with `"recorded": false`).
  `tests/conftest.py` sets it to `0`, so pytest runs never write to
  `scraper_runs` unless a test opts in with a temporary database. The refresh route honours it for
  the rows it writes itself.
* `UFC_RUN_ORIGIN`: the `origin` stored with the row: `script` (the default,
  for runs started by hand), `refresh` (set by the refresh route),
  `schedule` (set by `run_all.py`) or `demo` (rows written by
  `seed_demo.py`). Any other value is stored as `script`.

### Environment variables

A relative `UFC_DB_PATH` means:

* for `run_all.py`: relative to the repository root, whatever directory it
  is started from;
* for the app (`npm run dev`, `npm start`) and its Refresh button: relative
  to the directory the server was started in (normally the repository
  root); the route passes the scripts the absolute path, since they run
  from inside `scraper/`;
* for a script run by hand: relative to your current directory.

An absolute path avoids any doubt.

| Variable | Default | Used by |
|----------|---------|---------|
| `UFC_DB_PATH` | `database/ufc.db` | all scripts, `seed_demo.py`; a relative path is resolved as described below |
| `SCRAPE_DELAY` | `1` | minimum seconds between two requests |
| `HTTP_CONNECT_TIMEOUT` / `HTTP_READ_TIMEOUT` | `10` / `25` | every request |
| `HTTP_MAX_RETRIES` | `3` | retries on 429/5xx/timeouts/connection errors/truncated bodies |
| `SCRAPER_RUN_DEADLINE` | `540` | seconds after which a scraper's HTTP client makes no new request (`0` disables) |
| `AI_RUN_DEADLINE` | `540` | seconds the whole `analyze.py` run may take (`0` disables) |
| `FIGHTER_RECHECK_DAYS` | `7` | `scrape_fighters.py` re-checks fighters still without stats after this many days |
| `FIGHTER_STATS_MAX_AGE_DAYS` | `14` | `scrape_fighters.py` re-fetches next-event fighters whose stats are older than this (`0` re-fetches every run) |
| `REDDIT_USER_AGENT` | `script:ufc-betting-centre:v1.0 (by /u/your_reddit_username)` | `scrape_social.py` (see "Reddit User-Agent" above) |
| `SCRAPER_LOG_LEVEL` | `INFO` | `DEBUG` also logs every request |
| `ANTHROPIC_API_KEY` | none | `analyze.py` |
| `UFC_AI_MODEL` | `claude-opus-5-5` | `analyze.py` (for example `claude-sonnet-5-5` or `claude-haiku-5-5`) |
| `UFC_AI_EFFORT` | `medium` | `analyze.py` (`low`, `medium`, `high`, `xhigh`, `max`) |
| `UFC_AI_CONCURRENCY` | `3` | `analyze.py` parallel requests |
| `UFC_RECORD_RUNS` | `1` | all scripts: `0`/`false`/`no`/`off` stops recording runs in `scraper_runs` (see "Run recording") |
| `UFC_RUN_ORIGIN` | `script` | all scripts: origin stored with each run (`script`, `refresh`, `schedule` or `demo`) |

## Scheduled runs

`run_all.py` runs the same pipeline as the Refresh button, without the app:
the same steps in the same order (both read `steps.json`), each with the
Python that runs `run_all.py`, from inside `scraper/`, with
`UFC_RUN_ORIGIN=schedule` and the same 10 minute per-step timeout. Each
script's output is streamed with a `[step]` prefix, and a summary table ends
the run:

```
[run_all] STEP      STATUS   EXIT  TIME  MESSAGE
[run_all] events    FAILED   1     9.6s  Failed to fetch events page: ProxyError: ...
[run_all] fighters  SUCCESS  0     0.3s
[run_all] critics   SUCCESS  0     0.3s  critic sources: reached=0 failed=0; ...
[run_all] analyze   SKIPPED  0     0.2s  ANTHROPIC_API_KEY not set

[run_all] FAILED: events (10.4s)
```

```bash
scraper/venv/bin/python scraper/run_all.py                    # all five steps
scraper/venv/bin/python scraper/run_all.py --only events,critics
scraper/venv/bin/python scraper/run_all.py --skip analyze     # no Claude API calls
scraper/venv/bin/python scraper/run_all.py --dry-run          # print the plan, run nothing
```

Exit codes: `0` when every step succeeded, was skipped or saved part of its
data (`partial` steps are flagged as `DONE WITH WARNINGS`), `1` when a step
failed (the remaining steps still run), `2` when another refresh is running
(or the arguments are invalid), `130` when interrupted.

* Runs are recorded in `scraper_runs` with origin `schedule`, so the navbar's
  LAST SYNC shows them. A step that crashed or could not record its own row
  gets a `failed` row from `run_all.py`, as the refresh route does.
* Keys the app gets from `.env.local` (`ANTHROPIC_API_KEY`,
  `REDDIT_USER_AGENT`, ...) are read from the repository's `.env.local`
  and then `.env` for any variable not already set, because cron and Task
  Scheduler do not load them. `--dry-run` lists the files it found.
* A relative `UFC_DB_PATH` is resolved against the repository root, not the
  directory you start `run_all.py` from (cron and Task Scheduler start in
  your home directory or `System32`), so `database/test.db` means the same
  file as it does to the app. The steps get the absolute path.

### The refresh lock

`run_all.py` and `POST /api/refresh` share a lock file next to the database,
`database/ufc.db.refresh.lock` (`<UFC_DB_PATH>.refresh.lock`), so a
scheduled run and a click on Refresh never write at the same time. Whoever
comes second gets a refusal: the button shows "A refresh is already
running" (409), `run_all.py` prints who holds the lock and exits 2. The file
holds the holder's pid, origin, host and start time and is removed when the
run ends. If a run was killed and left it behind, it expires on its own: a
lock untouched for 30 minutes (holders touch it before every step) or, on
Mac and Linux, one whose process is gone is taken over by the next run. You
can also delete it by hand when nothing is running. The code is
`refresh_lock.py` and `src/lib/refreshLock.ts`; keep them in step.

### Mac and Linux: cron

`crontab -e`, then for example every 6 hours, at 25 minutes past. Use the
full path of your checkout: cron starts jobs in your home directory with a
minimal `PATH`, and the venv Python needs no activation.

```cron
25 */6 * * * cd /Users/me/ufc-betting-centre && scraper/venv/bin/python scraper/run_all.py >> database/run_all.log 2>&1
```

Add `--skip analyze` to a more frequent schedule if you want to limit Claude
API calls, and run the full pipeline less often. On a Mac, cron needs Full
Disk Access for checkouts under `~/Documents` or `~/Desktop`
(System Settings, Privacy & Security). Check a run with
`tail -n 20 database/run_all.log`; the exit code is in the summary line.

### Windows: Task Scheduler

From PowerShell (adjust the path; this runs every 6 hours from now):

```powershell
$repo = "C:\Users\me\ufc-betting-centre"
$action = New-ScheduledTaskAction -Execute "$repo\scraper\venv\Scripts\python.exe" `
  -Argument "scraper\run_all.py" -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) `
  -RepetitionInterval (New-TimeSpan -Hours 6)
Register-ScheduledTask -TaskName "UFC refresh" -Action $action -Trigger $trigger
```

Or in the Task Scheduler app: Create Basic Task, "Start a program", program
`C:\Users\me\ufc-betting-centre\scraper\venv\Scripts\python.exe`,
arguments `scraper\run_all.py`, "Start in" `C:\Users\me\ufc-betting-centre`.
To keep a log, use program `cmd.exe` with arguments
`/c scraper\venv\Scripts\python.exe scraper\run_all.py >> database\run_all.log 2>&1`.
The task's "Last Run Result" shows the exit code (`0x1` failed step, `0x2`
already running). On Windows a lock left behind by a killed run expires
after 30 minutes (there is no process check).

## How the pieces fit

* `http_client.py`: one `requests.Session` per run with a browser User-Agent
  (Reddit gets a descriptive one), a timeout on every request, exponential
  backoff with jitter on 429/5xx/timeouts/connection errors and truncated
  bodies (a `Retry-After` header wins, capped at 60 s), the `SCRAPE_DELAY`
  politeness gap, a per-host circuit breaker (after 3 failed URLs in a row on
  one host the rest of that host is skipped) and a run deadline
  (`SCRAPER_RUN_DEADLINE`, 540 s): after it no new request is made and no
  retry wait crosses it, so a step normally ends before the refresh route's
  600 s step timeout with what it has. This is not a hard bound (a server
  trickling bytes can hold one request past it). `analyze.py` has its own
  deadline (`AI_RUN_DEADLINE`) plus a 120 s per-request SDK timeout and 2 SDK
  retries.
* `common.py`: logging setup, `get_db()` (autocommit connection, schema
  applied idempotently), `atomic()` (transaction or nested savepoint) and
  `RunStats` (counters, summary line, exit code).
* Each scraper is split into pure parsers (`html -> dicts`, no network, no DB)
  and idempotent upserts, so re-running a scraper never duplicates rows:
  * events are keyed by name, and an event renamed on UFC.com (a Fight
    Night whose main event changed) is renamed in place: matched by its
    UFC.com URL (`events.source_url`, added by migration
    `database/migrations/0001_events_source_url.sql`), or for older rows
    without a URL by the same date plus a shared bout; an empty scraped date
    or location never overwrites a known one;
  * fights are keyed by event plus fighter pair in either corner order; a
    known winner or result field (method, round, time, detail) is never
    cleared by a scrape that lacks it; after a card is parsed, fights no
    longer listed and without a winner are deleted with their dependent rows
    (`predictions`, `recommended_bets`, `social_posts`, `odds_snapshots`;
    skipped when the card parsed nothing, a fight failed to save or more
    than half the card would go); a fight with manual odds or with legs in
    the bet ledger (`bet_legs`) is kept, with a warning;
  * results pass: finished events drop off the UFC.com listing, so after the
    listing run `scrape_events.py` re-fetches the stored `source_url` of up
    to 3 events dated in the last 4 days that still have a fight with neither
    a winner nor a `result_method` (newest first, skipping any page already
    fetched in the run). It only updates the winner and result columns of
    fights already in the database: no fight is inserted, changed or pruned,
    and a failed fetch is logged in a `results summary` line without failing
    the run;
  * result methods are normalised to `KO/TKO`, `Submission`, `Decision`,
    `DQ`, `Draw` or `No Contest` with the rest of the text in
    `result_detail` (`Decision - Unanimous` gives `Decision` / `Unanimous`);
    a draw or no contest comes from both corners' outcome markers and keeps
    the method text as the detail; an unknown method stores no method and
    the raw text as the detail;
  * fighters are keyed by their unique name; a fighter checked but still
    without any stats is fetched again after `FIGHTER_RECHECK_DAYS`, and a
    next-event fighter whose stats are older than
    `FIGHTER_STATS_MAX_AGE_DAYS` is fetched again (a 404 then keeps the old
    stats);
  * social posts are replaced per fight, only for fights where every search
    succeeded; critic picks are replaced per source (BetMMA, MMA Junkie),
    only for sources that answered with at least one pick; so a full or
    partial outage keeps the previous data;
  * critic picks are matched to a fighter on whole name tokens with accents
    folded: the full name, else the surname, else every token of the pick
    being a token of the name (`Khamzat` matches `Khamzat Chimaev`, `Reyes`
    matches `Calloway-Reyes`, but `Dan` no longer matches `Jordan`); a pick
    that fits both corners equally is dropped;
  * BetMMA handicapper picks store the quoted price in
    `predictions.odds_decimal`. Each run also appends one `odds_snapshots`
    row per fight side that has prices: the median of every handicapper
    price quoted for that side (negative-ROI handicappers included, since
    the price is the market's), `source='betmma'`, `market='moneyline'`,
    `selection='ml:<fighter_id>'`, `label` the fighter's name, `book='BetMMA
    consensus'`. Snapshots are history and are never replaced; a side gets a
    new row only when its median moved by at least 0.01 since its last
    BetMMA snapshot. Selection keys come from `selection.py`, shared with
    `seed_demo.py` (free-text bets use `normalize_selection`, which must
    match the TypeScript version; see
    `tests/fixtures/selection_normalization.json`);
  * AI rows and bets for a fight are replaced only after Claude returns a
    valid answer.

### AI prediction rows

`analyze.py` asks Claude for structured JSON (`output_config.format` with a
JSON schema) containing the pick, confidence, `method_of_victory`
(`KO/TKO`, `Submission` or `Decision`), the analysis and 2 to 3 bets. For each
fight it writes two `predictions` rows: the winner row (confidence of at least
0.51, method and analysis) and the loser row (1 minus that, no method or
reasoning). The split is strict so only the winner row passes the accuracy
route's `confidence >= 0.5` filter. The fight page takes the first `ai` row of
`ORDER BY source_type ASC, created_at DESC`, so the winner row is stamped one
second after the loser row, the same convention `seed_demo.py` uses. Requests
use the server-side refusal fallback (`fallbacks="default"`); a refusal or a
reply cut off at `max_tokens` counts as a failure for that fight and keeps its
previous analysis.

## Tests

```bash
cd scraper
venv/bin/python -m pytest          # or: scraper/venv/bin/python -m pytest scraper
```

The tests run fully offline: HTTP is replaced by fakes, every database is a
temporary SQLite file built from `database/schema.sql`, and `database/ufc.db`
is never opened. They cover the parsers (against fixtures), slug generation
with diacritics, date parsing, idempotent upserts, the retry, backoff,
`Retry-After` and circuit-breaker logic, failure isolation, the AI row
ordering, the BetMMA price and consensus-snapshot rules, fight result
parsing and the results pass, stale-stats re-fetching, the Reddit User-Agent
setting, and a `seed_demo.py` run against a temp database.

## Live selectors were NOT verified

The HTML fixtures in `tests/fixtures/` are synthetic. They were written by
hand from the selectors and regular expressions in the parser code, not
captured from the real sites, because ufc.com, tapology.com, sherdog.com,
reddit.com, betmma.tips and duckduckgo.com were all unreachable from the
environment where this code was last changed. The tests prove that the parsers
do what the code says against that markup; they do not prove that the live
sites still use it. Before relying on a scraper, run it once against the live
site (`doctor.py check`, see the top of this file) and check its summary line.
When a site changes, save a real page with `doctor.py capture` and update the
parser and its test.

Selectors and formats added without any live page to check them against, the
first things to verify once the sites are reachable:

* `scrape_events.py` results: `.c-listing-fight__result-text.round`,
  `.time` and `.method` inside each `.c-listing-fight`, the
  `.c-listing-fight__outcome--draw` and `--no-contest` (or `--nc`) corner
  markers, and method text shaped like `KO/TKO - Punches` or
  `Decision - Unanimous` (fixture `ufc_event_card_results.html`, marked
  synthetic). If ufc.com uses other class names, results stay empty (nothing
  is cleared) and the results pass keeps re-fetching up to 3 recent events
  per run until they are 4 days old.
* The existing winner detection still assumes the blue corner is listed
  first on ufc.com.
* `scrape_critics.py` prices: the `{units}u @{decimal odds}` text after each
  BetMMA handicapper link (fixture `betmma_tips.html`). American odds or a
  different layout would leave `odds_decimal` empty and add no snapshots.
* Reddit: check that requests with your `REDDIT_USER_AGENT` are answered
  (not 429 or 403) before relying on `scrape_social.py`.
