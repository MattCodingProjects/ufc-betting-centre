# Checkpoint: 2026-12-02 (polish pass complete)

Commit: `670d6b6` (a local tag `checkpoint-2026-12-02-polish` was created, but the session's git proxy refused to push tags)
Branch: `claude/intelligent-babbage-m6f2bh` (contains everything on `ui/brutalist-redesign` plus the work below)

## State at this checkpoint

- `npx tsc --noEmit`: clean
- `npm run lint`: 0 errors, 4 pre-existing warnings (two `<img>` warnings, two unused eslint-disable directives)
- `npm run build`: succeeds
- `scraper/venv/bin/python -m pytest scraper`: 124 passed
- Every page and API route returns 200 against the demo seed

## What landed since `ecd5ff5`

### Dev tooling
- `scraper/seed_demo.py`: offline demo database with fictional events, fighters, predictions, critic picks, posts and past results (`--reset`, `--remove`). See SETUP.md "Demo data".

### UI polish pass, Phase 5 (plan `docs/superpowers/plans/2026-05-07-ui-polish-pass.md`)
- Focus rings visible on every focusable element (card links made block level, parlay selects no longer suppress outline).
- No horizontal overflow at 375, 768 or 1280 on any page; desktop layout unchanged.
- Skeleton shapes match their content; shimmer now sweeps left to right; reduced motion respected; announced to screen readers.
- Critics page retry and error handling fixed.
- Lint went from 14 errors to 0.

### Independent review fixes (UI)
- Parlay legs keep their graded result forever (results fetched by slip fight ids, no 7 day window).
- Accuracy counts exactly one AI pick per fight.
- Unknown event ids show "not found" instead of an error with a useless retry.
- FightRow fighter columns align correctly below md.
- Refresh data reloads the list silently.
- Label and mono-data tokens carry their font family and casing; page H1s use `text-display-lg`; leftover hard-coded small sizes replaced with tokens.
- EmptyStates for empty critics data and fightless events.

### Scrapers (offline only, live sites unreachable from the build environment)
- Shared HTTP client: timeouts, retry with backoff and jitter, Retry-After, per-host circuit breaker, run deadline so steps finish inside the refresh route's 600 s limit.
- Structured logging, per-item failure isolation, idempotent upserts, pure parser functions.
- Data safety: social posts replaced per fight and critic picks per source only when the fetch succeeded; dropped fights pruned; renamed events updated in place (new nullable `events.source_url` column, added by a guarded ALTER).
- analyze.py: winner row unambiguous, `method_of_victory` stored, structured JSON output, model `claude-opus-5-5` by default (`UFC_AI_MODEL`), confidence strictly above 0.5, server-side refusal fallback, bounded timeouts.
- 124 offline tests with synthetic fixtures.

## Needs the owner

1. **Run the scrapers against the live sites.** Selectors were never verified here. See `scraper/README.md`.
2. **Cost:** analyze.py now defaults to Claude Opus 5.5 (Sonnet before). Set `UFC_AI_MODEL=claude-sonnet-5-5` for cheaper runs.
3. **Design decisions:** FightRow shows the favoured AI % in ufc-green while the fight page and critics use teal; fighter tiles scale and shadow on hover, which the polish spec's card recipe forbids. Pick one direction for each.
4. **Name parsing:** `fix_name` in `scraper/scrape_events.py` turns "McGregor" into "Mc Gregor" and cannot split "Reinierde Ridder". Fixing it changes fighter name keys and needs a migration plus live markup.
5. **Winner detection** assumes the blue corner is listed first on ufc.com. Verify on a real results page.
6. Duplicate events created by renames before this checkpoint are not merged automatically.

## How to roll back to here

```bash
git checkout 670d6b6
```
