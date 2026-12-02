# Scrapers

Python scripts that fill `database/ufc.db` (schema in `database/schema.sql`)
for the dashboard. The app's refresh button (`POST /api/refresh`, see
`src/app/api/refresh/route.ts`) runs them in this order with
`scraper/venv/bin/python3`, from inside `scraper/`, and only looks at each
script's exit code (0 = success, anything else = that step shows as failed):

| Step | Script | Reads | Writes |
|------|--------|-------|--------|
| 1 | `scrape_events.py` | ufc.com/events and each event page | `events`, `fighters` (names), `fights` |
| 2 | `scrape_fighters.py` | ufc.com/athlete/<slug> for the next event's fighters | `fighters` stats |
| 3 | `scrape_social.py` | reddit.com search JSON (r/MMA, r/MMAbetting) | `social_posts` |
| 4 | `scrape_critics.py` | betmma.tips, duckduckgo.com (to find the article), mmajunkie.usatoday.com | `predictions` (`source_type='critic'`) |
| 5 | `analyze.py` | the DB, plus the Claude API | `predictions` (`source_type='ai'`), `recommended_bets` |

`seed_demo.py` is separate: it fills the database with clearly fictional demo
data for offline development (`python3 scraper/seed_demo.py --reset`).

## Setup

```bash
python3 -m venv scraper/venv
scraper/venv/bin/pip install -r scraper/requirements-dev.txt   # or requirements.txt without pytest
```

The Anthropic SDK pinned here (2.x) needs Python 3.10 or newer.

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

### Environment variables

| Variable | Default | Used by |
|----------|---------|---------|
| `UFC_DB_PATH` | `database/ufc.db` | all scripts, `seed_demo.py` |
| `SCRAPE_DELAY` | `1` | minimum seconds between two requests |
| `HTTP_CONNECT_TIMEOUT` / `HTTP_READ_TIMEOUT` | `10` / `25` | every request |
| `HTTP_MAX_RETRIES` | `3` | retries on 429/5xx/timeouts/connection errors/truncated bodies |
| `SCRAPER_RUN_DEADLINE` | `540` | seconds after which a scraper's HTTP client makes no new request (`0` disables) |
| `AI_RUN_DEADLINE` | `540` | seconds the whole `analyze.py` run may take (`0` disables) |
| `FIGHTER_RECHECK_DAYS` | `7` | `scrape_fighters.py` re-checks fighters still without stats after this many days |
| `SCRAPER_LOG_LEVEL` | `INFO` | `DEBUG` also logs every request |
| `ANTHROPIC_API_KEY` | none | `analyze.py` |
| `UFC_AI_MODEL` | `claude-opus-5-5` | `analyze.py` (for example `claude-sonnet-5-5` or `claude-haiku-5-5`) |
| `UFC_AI_EFFORT` | `medium` | `analyze.py` (`low`, `medium`, `high`, `xhigh`, `max`) |
| `UFC_AI_CONCURRENCY` | `3` | `analyze.py` parallel requests |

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
    UFC.com URL (`events.source_url`, a nullable column `common.get_db` adds
    with an idempotent `ALTER TABLE`), or for older rows without a URL by
    the same date plus a shared bout; an empty scraped date or location
    never overwrites a known one;
  * fights are keyed by event plus fighter pair in either corner order; a
    known winner is never cleared; after a card is parsed, fights no longer
    listed and without a winner are deleted with their dependent rows
    (skipped when the card parsed nothing, a fight failed to save or more
    than half the card would go);
  * fighters are keyed by their unique name; a fighter checked but still
    without any stats is fetched again after `FIGHTER_RECHECK_DAYS`;
  * social posts are replaced per fight, only for fights where every search
    succeeded; critic picks are replaced per source (BetMMA, MMA Junkie),
    only for sources that answered with at least one pick; so a full or
    partial outage keeps the previous data;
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
ordering, and a `seed_demo.py` run against a temp database.

## Live selectors were NOT verified

The HTML fixtures in `tests/fixtures/` are synthetic. They were written by
hand from the selectors and regular expressions in the parser code, not
captured from the real sites, because ufc.com, tapology.com, sherdog.com,
reddit.com, betmma.tips and duckduckgo.com were all unreachable from the
environment where this code was last changed. The tests prove that the parsers
do what the code says against that markup; they do not prove that the live
sites still use it. Before relying on a scraper, run it once against the live
site with `SCRAPER_LOG_LEVEL=DEBUG` and check its summary line. When a site
changes, save a real page into `tests/fixtures/` (trimmed, with a header comment
saying where and when it was captured) and update the parser and its test.
