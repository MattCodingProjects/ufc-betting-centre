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
- **Fight page**: tale of the tape, the AI pick (its win probability, method
  and reasoning), recommended bets, critic picks and Reddit posts for the
  bout. Once the fight has a result, a RESULT banner names the winner,
  method, round, time and detail (or DRAW / NO CONTEST), the AI pick is
  marked HIT or MISS, each critic pick RIGHT or WRONG, and the head-to-head
  marks the winner with a W and dims the loser.
- **Value panel** (fight page): model probability against the market price
  per fighter, edge in points, EV per $100, the opening and current line with
  a sparkline, and a suggested stake. Lines come from scraped BetMMA consensus
  prices or are entered by hand (American or decimal odds). **De-vig rule**:
  the two sides' current prices are de-vigged (margin removed proportionally)
  only when both come from the same source and book and were captured within
  an hour of each other, with a margin of 0 or more; otherwise each side is
  measured against its own implied probability, labelled VIG NOT REMOVED (a
  price you type is never de-vigged against a book's price). A side whose EV
  is not positive never shows a positive edge: when the model beats the
  de-vigged price but not the vig, the edge is measured against the price with
  vig. The same rule drives recommended bets, EDGE chips, TOP VALUE, /value
  and the hero count. ADD TO PARLAY on each side card (and on recommended
  bets, TOP VALUE and /value rows) puts the leg on the parlay slip, exactly as
  the parlay page would, refusing duplicates and contradictions. Stakes use
  fractional Kelly (default 1/4 Kelly, capped at 5%
  of a $1,000 bankroll, all editable and kept in your browser's
  localStorage). **Kelly caveat**: Kelly sizing is only as good as the
  probability fed into it, and the AI probabilities are not calibrated, so
  treat a stake as an upper bound for a bet you would make anyway, never as a
  reason to bet.
- **Recommended bets** (fight page): an "X to win" card is X's moneyline,
  priced from X's line with the AI's win probability for X and the value
  panel's fair probability, so both show the same edge and stake (and LOG BET
  stores that probability); only when the AI has no probability for X does
  the card use Claude's bet confidence, labelled CLAUDE BET CONFIDENCE. Other
  picks show EDGE VS IMPLIED (Claude's bet confidence against the price with
  vig).
- **Edge precision**: every edge in the app is shown in whole points, rounded
  (one decimal under 1 point), and its colour (teal from +2, red from -2) and
  the value spot count follow the number shown.
- **Critics** (`/critics`): a pick matrix per event (past events show the
  winner and a hit or miss per cell) and a leaderboard of critics, the AI and
  the critic consensus, ranked by the 95% Wilson lower bound of their hit rate,
  with record, units won on priced picks and recent form. A HOW TO READ key
  spells out the matrix colours (teal and red picks are the left and right
  fighter before a result; on a fight page they mean WITH AI and VS AI), and
  the teal header name is tagged CONSENSUS or WINNER. On a phone the event
  chips are one sideways-scrolling row.
- **Accuracy** (`/accuracy`): the AI's hit rate, Brier score and log loss, a
  calibration chart, breakdowns by card position, weight class, method and
  event, and baselines (coin flip, critic consensus, market favourite).
- **Past events** (`/events`): an archive of completed cards by month with the
  main event result and the AI's tally; past event pages show each result
  (winner, method, round, time) and whether the AI pick won.
- **Top value** (home): a TOP VALUE board with the five best positive-EV
  spots on upcoming cards: moneyline sides (AI probability against the
  latest price, de-vigged under the value panel's rule) and priced
  recommended bets (Claude's confidence against the latest price, vig not
  removed; a recommended "X to win" is X's moneyline, so it is left out when
  X's moneyline side is already listed). Each row shows price, model and fair
  probability, edge, EV per $100 and a stake from your bankroll settings. The
  hero counts the next card's value spots (positive EV and an edge shown as
  +2 points or more) and links to them on /value; SEE ALL N SPOTS opens the
  full list.
- **Value spots** (`/value`): every positive-EV spot on upcoming cards, with
  filters by event, kind (moneyline or other bets) and value spots only, sorted
  by EV or edge (filters live in the URL), each row linking to its fight.
- **EDGE chips** (event page): an upcoming fight with a positive model edge
  shows EDGE +N (whole points, rounded) next to that fighter, teal from +2.
  The event API returns each side's latest price, fair probability, edge and
  EV.
- **Fighters** (`/fighters`): search by name or nickname (case and accent
  insensitive, so `omalley` finds O'Malley), weight class chips with counts,
  upcoming cards or all fighters, and sort by name, most wins, win % or last
  fought; the filters live in the URL. Profiles show stats, streak and fight
  history with results (method and round), plus a COMPARE button.
- **Compare** (`/fighters/compare?a=17&b=23`): pick two fighters by search,
  swap them, see a scheduled or past meeting, and a tale of the tape with
  height and reach (parsed from feet and inches, inches or cm), age, record,
  win % and the stat advantages each fighter holds.
- **Parlay builder** (`/parlay`): build a slip from upcoming fights (AI
  moneyline sides, Claude's recommended bets and the inverse of
  single-condition rounds and distance picks; combined picks such as
  "X ML + Over 1.5 rounds" have no inverse). A recommendation that backs the
  same bet as another market (Claude recommending the AI's moneyline side)
  is listed once, keeping the one with a price and a model probability. Each
  leg takes its latest recorded price, which you can edit (American or
  decimal); the decimal price is kept exactly as entered or scraped. The slip
  shows the combined price and probability, payout, EV, edge vs the implied
  probability of the combined price (vig not removed) and a Kelly stake from
  the value panel's bankroll settings, and is kept in localStorage. After
  LOG PARLAY the page offers CLEAR SLIP, and it warns when the identical
  slip is already open in the ledger.
  - **Blocked legs**: a leg already on the slip, or one that cannot win
    together with a leg on it (both moneyline sides, a pick and its inverse,
    "A by KO/TKO" with "B to win", "Over 3.5 rounds" with "goes the
    distance" on a three round bout, "Under 4.5 rounds" with it on a title
    bout), is refused when you add it. A main event is only taken to be
    five rounds from its card position, so legs that both win on a decision
    after three rounds (such as "Under 4.5 rounds" and "goes the distance")
    stay allowed there.
  - **Correlated legs**: two legs on the same fight are flagged, EV and edge
    are greyed out as UNRELIABLE (CORRELATED LEGS) and Kelly is off for the
    slip, because multiplying their probabilities is wrong. The LOG PARLAY
    dialog does the same (model, edge and EV UNRELIABLE, STAKE NO BET) and
    the bet is logged with no model probability.
  - **Grading** once a fight is final: moneyline legs win or lose, and a
    Draw voids them; method legs win only when that fighter wins by that
    method (a Draw or a DQ loses); rounds legs compare the elapsed time with
    N.5 rounds and Over wins at exactly the line (a stoppage at 2:30 of round
    3 is Over 2.5); "goes the distance" means a decision or a draw at 5:00 of
    round 3 or round 5, whatever the card position (a co-main promoted when
    the main event falls off is still three rounds). A technical decision or
    technical draw (the method or its detail says so) does not go the
    distance, nor does a decision at any other clock; a title bout decided
    at 5:00 of round 3 must have been technical without saying so, and is
    MANUAL; combined
    picks need every part to win, and one with a void part (a Draw on its
    moneyline part) is MANUAL, since books settle those differently. A No
    Contest voids every leg on the fight, and void legs drop out of the
    price. A leg the grader cannot settle (an unrecognised pick, a result
    without round or time) is MANUAL: you mark it WON, LOST or VOID.
- **Bet ledger** (`/ledger`): LOG BET on the fight page's value cards (the
  moneyline at the current price, with the Kelly stake prefilled), on each
  recommended bet, and LOG PARLAY on the parlay slip (every leg at its slip
  price) open a dialog to confirm the stake and each price before the bet is
  saved. The dialog names each leg's fight, logs a prefilled price exactly
  (a typed American price is converted once), shows the model %, implied %,
  edge, EV and NO BET verdict at the typed price (a single moneyline's edge
  is against the fair price, as on the value panel, while it has the sign of
  EV at that price; otherwise it reads EDGE VS IMPLIED), and warns (without
  blocking) when the stake is above your Kelly cap or bankroll or the same
  bet is already open. The ledger shows tiles for bets, total staked, profit, ROI (profit
  over the stake of won and lost bets; voids returned the stake), win rate
  (won over won plus lost) and average CLV, a bankroll curve (your bankroll
  setting plus the running profit of settled bets, with a table view), and
  every bet with its legs, status, payout and CLV. Open bets can be settled
  WON, LOST or VOID by hand or deleted; settled ones can be reopened, which
  clears every hand grade on the bet so its legs are graded again from the
  fight results (a GRADE IT leg asks again). A leg still ungraded on a bet
  settled by hand shows SETTLED BY HAND, and a void leg, or any leg of a void
  bet, shows CLV N/A (VOID) like the bet.
  - **Auto-settlement**: each time the ledger loads, the legs of open bets are
    graded against the fight results with the parlay builder's rules
    (`gradeLeg`, so a Draw or No Contest voids a moneyline leg). A bet is
    LOST as soon as a leg lost, VOID when every leg is void, WON when every
    leg that is not void won, otherwise OPEN. Payout is the stake times the
    product of the prices of the legs that are not void when won, the stake
    when void, 0 when lost. A leg the grader cannot read is GRADE IT: mark it
    WON, LOST or VOID on the bet (a void leg drops out of a parlay's price).
    Settled bets are stored and not re-graded unless you reopen them.
  - **CLV** (closing line value) of a leg is `price taken / closing price - 1`,
    where the closing price is the last market price recorded for the same
    selection (`odds_snapshots`, prices you typed excluded) before the event starts, taken as 22:00 UTC on the event
    date (the same cut-off as the accuracy page's market baseline). Positive
    CLV means you beat the closing line, the best single sign of a bettor's
    edge. A parlay's CLV compares the product of its taken prices with the
    product of the closing prices. Before the card starts the latest price
    stands in (marked LIVE); the average CLV tile counts only bets whose
    closing line is final. A void bet has no CLV (N/A · VOID) and is left
    out of the average.
  - **Kept fights**: a fight that drops off a scraped card is not deleted
    while ledger legs reference it (the scraper logs a warning); settle or
    void that bet by hand.
- **Freshness**: the navbar shows LAST SYNC with its age ("3 MIN", "2 H",
  "1 D" ago; teal fresh, gold
  stale, red failed; click or press it to open a panel with each scraper's
  state and age, Escape closes it), and the home page shows one chip per
  scraper. Every scraper run is recorded in `scraper_runs`.

## API conventions

Every route under `src/app/api` answers JSON with `Cache-Control: no-store`,
errors included (the refresh progress stream is `no-cache, no-store`).
Errors have the shape `{ "error": "message" }`:

- 400 for an invalid parameter (ids must be positive integers without sign
  or leading zeros); unknown query parameters are ignored.
- 404 for an unknown resource.
- 403 for a cross-origin write, or for deleting a price not entered by hand.
- 409 while a refresh is already running.
- 413 for an oversized body and 415 for a Content-Type other than JSON
  (`POST /api/odds`, `POST /api/bets`, `PATCH /api/bets/[id]`).
- 500 `{ "error": "Internal error" }` for an unexpected exception, with no
  details; the cause and stack go to the server log.

Writes (`POST /api/refresh`, `POST` and `DELETE /api/odds`, `POST /api/bets`,
`PATCH` and `DELETE /api/bets/[id]`) need a Host
header of `localhost`, `127.0.0.1`, `::1` or a name listed in
`UFC_ALLOWED_HOSTS`, and a matching Origin when one is sent. The helpers live
in `src/lib/api.ts` (`withErrorHandling`, `jsonOk`, `jsonError`, `idParam`).

### Bet ledger API

- `GET /api/bets?status=&limit=&offset=`: settles open bets from the fight
  results, then returns `{ bets, total, limit, offset, summary, curve }`.
  `status` is `open`, `won`, `lost` or `void`; `limit` 1 to 200 (default 50);
  newest first. `summary` (tiles) and `curve` (settled bets in settlement
  order with the running profit) cover the whole ledger whatever the filter.
  Each bet carries its legs with the taken price, closing price and CLV.
- `POST /api/bets` (JSON, 8 KB max): `{ stake, legs: [{ fightId, odds,
  selection | fighterId, market?, label? }], kind?, modelProbability?, note?,
  book? }`. `stake` is above 0 (cents); `odds` 1.01 to 1001, decimal or
  American text; `selection` is `ml:<fighterId>` or a pick (stored as
  `bet:<normalized pick>`, as in `odds_snapshots`). `kind` (`single` or
  `parlay`), when sent, must match the number of legs (1, or 2 to 12).
  Unknown fights are 404; a fighter outside the fight or a repeated leg is
  400. Returns 201 with the bet.
- `PATCH /api/bets/[id]` (JSON, 4 KB max): `{ status?, note?, legs?: [{ id,
  status }] }`. `status` `won`, `lost` or `void` settles by hand (open legs
  follow a won or void), `open` reopens for re-grading (every leg goes back
  to open, so hand grades are cleared); `note` null clears it; `legs` marks
  legs (typically GRADE IT ones) and re-settles the bet.
- `DELETE /api/bets/[id]`: removes the bet and its legs.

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

To refresh the data on a schedule (cron, Task Scheduler) instead of with the
Refresh button, run `scraper/venv/bin/python scraper/run_all.py`: the same
steps, sharing a lock with the button so the two never overlap. See
"Scheduled runs" in [scraper/README.md](scraper/README.md).

## Demo data

The scraper sites may be unreachable (sandbox, CI) or you may just want a
populated UI. The offline demo seed fills every table with clearly fictional
data (events named `Demo ...`, invented fighters, picks, odds, results,
scraper runs and a few ledger bets, settled and open):

```bash
python3 scraper/seed_demo.py           # seed if no demo rows exist yet
python3 scraper/seed_demo.py --reset   # delete demo rows, then seed fresh
python3 scraper/seed_demo.py --remove  # delete demo rows only
```

Stdlib only, no venv needed. Dates are relative to today, so rerun with
`--reset` when the upcoming demo events drift into the past. Useful pages
after seeding: `/events/1` (upcoming), `/events/1/fights/1` (value panel),
`/events/4` (past results), `/fighters/29`, `/fighters/compare?a=17&b=23`,
`/parlay`, `/accuracy`, `/critics`, `/ledger`. `--remove` also deletes every
ledger bet with a leg on a demo fight.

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
| `UFC_ALLOWED_HOSTS` | none | app writes (`POST /api/refresh`, `POST`/`DELETE /api/odds`, `POST /api/bets`, `PATCH`/`DELETE /api/bets/[id]`) | Comma-separated extra host names (a port is ignored) the app may be reached under for requests that change data, e.g. `ufc.lan,192.168.1.20`. `localhost`, `127.0.0.1` and `::1` are always allowed; any other Host header gets 403, which blocks DNS rebinding. |

`scraper/README.md` covers the scrapers in more depth.

## Project layout

```
src/app/                  pages (App Router) and API routes under src/app/api/
  page.tsx                upcoming events (home)
  events/                 /events archive, /events/[id], /events/[id]/fights/[id]
  accuracy/ critics/ fighters/ parlay/ ledger/
  api/                    events, archive, fighters (+ search), predictions,
                          critics/leaderboard, accuracy, odds, value, bets,
                          parlay/options, parlay/results, status, refresh
src/components/           UI components (ui/ holds Skeleton, EmptyState, ErrorState)
src/lib/                  db and migration runner, odds and Kelly maths, parlay
                          grading, bet ledger (bets.ts, betLedger.ts), fighter search helpers, accuracy scoring,
                          freshness, API helpers, shared types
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
  `python scraper/doctor.py check` verifies every source in a few minutes; see
  "Verifying against the live sites" in `scraper/README.md`.
- **AI probabilities are uncalibrated.** They are a language model's stated
  confidence, not a fitted model. Check `/accuracy` (calibration chart and
  Brier score against the coin flip baseline) before reading anything into
  an edge, and remember that small samples say little.
- **Not betting advice.** Edges, EV and Kelly stakes are arithmetic on those
  probabilities. Bet only what you can afford to lose, where it is legal for
  you.
