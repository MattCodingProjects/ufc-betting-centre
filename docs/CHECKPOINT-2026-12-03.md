# Checkpoint: 2026-12-03 (end of the autonomous run)

Branch: `claude/intelligent-babbage-m6f2bh`. Code state: commit `9813b04`. Previous checkpoint: `docs/CHECKPOINT-2026-12-02.md` (commit `670d6b6`, polish pass done).
Since then: about 200 commits, 182 files changed. The full log, with commit ranges per item, is `docs/superpowers/progress/autonomous-run-2026-12-02.md`.

## State at this checkpoint

- `npm test` (vitest): 730 passed
- `scraper/venv/bin/python -m pytest scraper -q`: 399 passed, 1 skipped (the live fixtures test, which waits for `doctor.py capture`)
- `npx tsc --noEmit`: clean; `npm run lint`: 0 errors, 1 existing warning (`<img>` in FighterPhoto)
- `npm run build`: succeeds
- `node e2e/smoke.cjs`: 49/49 (every page at 375, 768, 1280, plus behaviour checks)
- axe (WCAG 2.2 AA): 0 violations on every page audited
- Final independent review of iteration 5: all findings fixed (correlated slips in LOG PARLAY, moneyline cards priced off the AI probability, one edge precision and colour rule, void bets out of AVG CLV, slip sync test, flaky migration parity test)

## What is new since the previous checkpoint

**Foundations**
- One migration system for the app and the scrapers (`database/migrations/`, `src/lib/migrate.ts`, `scraper/migrate.py`), with a backup to `database/backups/` before any migration runs.
- Website test suite (vitest), shared API helpers (`src/lib/api.ts`: validation, `{error}` responses, `Cache-Control: no-store`, same origin plus a Host allowlist on writes), page smoke test (`e2e/smoke.cjs`).
- Demo data covering every feature: `python3 scraper/seed_demo.py --reset`.

**Betting features**
- Fight page VALUE panel: enter a sportsbook line, see model vs market probability, edge, EV, a quarter Kelly stake capped at 5%, line movement. A price you type is never de-vigged against another book's price.
- `/value`: every current value spot, filterable; TOP VALUE board on home; EDGE chips on event cards.
- Parlay: live prices per leg, grading on results (method, rounds, distance, draws, No Contest), conflict blocking, correlated legs flagged, Kelly stake, ADD TO PARLAY from the fight page and value lists.
- Bet ledger (`/ledger`): LOG BET from the fight page, recommended bets and the parlay slip; automatic settlement; closing line value against market prices; P&L tiles and bankroll chart.
- Critic leaderboard (Wilson ranked, with AI and consensus rows), `/accuracy` with calibration, Brier score and baselines, `/events` archive with results, fighter search, filters and compare.
- Past fight pages show the result, AI HIT/MISS and each critic RIGHT/WRONG.
- Data freshness: real LAST SYNC in the navbar, a status chip per scraper, SKIPPED shown when there is no API key.

**Scrapers**
- Retries, timeouts, run deadlines inside the refresh limit, per-item failure isolation, idempotent writes, data never wiped by a partial outage.
- New data: BetMMA prices and consensus odds, fight result method/round/time, a results pass for recent events.
- `scraper/doctor.py`: check selectors against the live sites, dry-run into a copy of your database, capture real pages as test fixtures.
- `scraper/run_all.py`: the Refresh pipeline for cron or Task Scheduler, sharing a lock with the Refresh button.

**Quality**
- Five independent code reviews, a product QA walkthrough as a bettor, and an accessibility audit; every confirmed finding fixed with a regression test.

## Needs the owner

1. **Verify the scrapers live** (they were never reachable from the build environment):
   ```bash
   python scraper/doctor.py check
   python scraper/doctor.py dry-run
   python scraper/doctor.py capture
   ```
   Commit the captured fixtures under `scraper/tests/fixtures/live/`. Also confirm ufc.com lists the blue corner first (winner detection depends on it).
2. **AI model cost**: `scraper/analyze.py` defaults to `claude-opus-5-5`. Set `UFC_AI_MODEL=claude-sonnet-5-5` for cheaper runs.
3. **Design calls**: favoured AI % is ufc-green on fight cards but teal elsewhere; fighter tiles scale on hover (the spec's card recipe forbids it). `ufc-gray-2` was brightened from #666666 to #808080 and a darker red was added for small white-on-red text, for contrast.
4. **Grading rules** chosen during the run (README "Parlay" section): a combined pick with a voided part is graded MANUAL; the conflict check ignores technical decisions (it errs on blocking).
5. **Name parsing**: `fix_name` in `scraper/scrape_events.py` turns "McGregor" into "Mc Gregor" and cannot split concatenated names; fixing it changes fighter keys and needs a migration.
6. **Existing duplicate events** created by renames before the rename fix are not merged automatically.
7. **Windows**: the scheduled runner's lock and Task Scheduler instructions are untested on Windows.
8. **Demo data quirks** (fictional, seed only): some fighters' records contradict their history and some are booked on two cards.

## How to roll back to here

```bash
git checkout 9813b04
```
(The previous checkpoint is `670d6b6`.)
