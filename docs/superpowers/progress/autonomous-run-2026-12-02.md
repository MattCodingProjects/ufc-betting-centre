# Autonomous run, 2026-12-02

Owner is offline for ~6 hours. This file is the single source of truth for
what the run has done and what comes next. Each loop iteration reads it first
and updates it before ending.

## Environment notes

- Branch: `claude/intelligent-babbage-m6f2bh` (fast-forwarded to `ui/brutalist-redesign` at ecd5ff5).
- Node 22, Python 3.13. `npm ci` done. No `database/ufc.db` is committed, so pages need seed data to render.
- Network policy blocks every scraper target host (ufc.com, tapology.com, sherdog.com, reddit.com, betmma.tips, duckduckgo.com). Scraper work is offline only: parsing against fixtures, robustness, tests. Live verification must be done by the owner.
- No `ANTHROPIC_API_KEY` in this container, so `scraper/analyze.py` cannot be exercised live.

## Stages

1. [ ] Phase 5 of `docs/superpowers/plans/2026-05-07-ui-polish-pass.md` (Tasks 29 to 32 plus final wrap-up)
2. [ ] Independent review of the polish pass, fix confirmed findings
3. [ ] Checkpoint: commit, push, tag, write `docs/CHECKPOINT-2026-12-02.md`
4. [ ] Project review, feature expansion, scraper polish (iterative)

## Log

- Iteration 1: setup, deps installed, network survey done.
- Demo seed added (463f2d1): `python3 scraper/seed_demo.py` (`--reset`, `--remove`). Event 1 upcoming (fights 1 to 12), event 3 deliberately unanalysed, events 4 and 5 past. Fighter 29 is a good profile.
- Phase 5 agent and scraper-polish agent launched in parallel.

## Backlog (app bugs found while seeding, for stage 4)

1. Fight page back link always reads "EVENT": `src/app/events/[eventId]/fights/[fightId]/page.tsx:111` reads `data.event` that the fight API never returns.
2. Main event labelled "MAIN CARD": same page line ~115 assumes `bout_order === 1` is the main event, but it has the highest bout_order.
3. AI pick can show as "not generated": fight API sorts predictions by type and created time only; `scraper/analyze.py` writes winner and loser AI rows in the same second. analyze.py also never fills `method_of_victory`.
4. Refresh progress panel lists 4 steps, `/api/refresh` runs 5 (critic picks missing): `src/app/page.tsx:36,49,77`.
5. Reddit authors rendered `r/<user>` instead of `u/<user>`: `src/components/SocialFeed.tsx:35`.
6. Past events show "COUNTDOWN LIVE" forever: `src/components/CountdownTimer.tsx:20`.
7. Fighter "Recent Fights" mixes upcoming bouts and shows no results: `src/app/api/fighters/[fighterId]/route.ts:29`.
