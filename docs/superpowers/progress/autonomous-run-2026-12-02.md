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

1. [x] Phase 5 of `docs/superpowers/plans/2026-05-07-ui-polish-pass.md` (Tasks 29 to 32 plus final wrap-up)
2. [x] Independent review of the polish pass, fix confirmed findings
3. [x] Checkpoint: commit, push, tag, write `docs/CHECKPOINT-2026-12-02.md`
4. [x] Project review, feature expansion, scraper polish (iterative)

## Log

- Iteration 1: setup, deps installed, network survey done.
- Demo seed added (463f2d1): `python3 scraper/seed_demo.py` (`--reset`, `--remove`). Event 1 upcoming (fights 1 to 12), event 3 deliberately unanalysed, events 4 and 5 past. Fighter 29 is a good profile.
- Phase 5 agent and scraper-polish agent launched in parallel.
- Scraper polish round 1 done (0c833de..703bd6b, 9 commits): shared HTTP client with retry/backoff/circuit breaker, structured logging, per-item failure isolation, idempotent upserts, pure parsers, 99 offline pytest tests (`scraper/venv/bin/python -m pytest scraper`). analyze.py: winner row ordering fixed, method_of_victory stored, structured JSON output, default model `claude-opus-5-5` (env `UFC_AI_MODEL`), server-side refusal fallback on. Verified SDK 2.16.0 accepts the params. Backlog item 3 resolved.
  - Scraper follow-ups: capture real trimmed pages as fixtures once hosts are reachable; drop unused `praw` pin; add `confidence DESC, id` tie-breaker in fight route; tighten `match_fighter` substring fallback; consider Batch API for analyze; Reddit User-Agent.

- Phase 5 done (dc40ca5..f666e4f): focus rings fixed (block-level card links, parlay selects), mobile overflow fixed on every page at 375/768, skeleton shapes tuned on fighters/critics/parlay, shimmer direction fixed, critics retry/error handling fixed, lint 14 errors to 0. tsc, lint, build all pass.
  - Left alone: PredictionAccuracy pops in with layout shift and no skeleton; CriticPicks / Tale of the Tape / parlay legs crammed at 375; critics event-switch race (stale response can overwrite newer); fighters pages lint passes only because of an unrelated eslint-disable.
- Stage 2: two independent reviewers launched (UI diff, scraper diff).
  - Scraper review: 3 important (partial Reddit outage wipes posts; one critic source failing deletes the other's picks; no overall deadline vs the 600 s refresh step timeout), 2 severe pre-existing (event renames create duplicate upcoming events; replaced bouts never removed), nits (0.50 pick double counted in accuracy, tests lock in wipe behaviour, ChunkedEncodingError not retried, diacritic-slug fighters never re-fetched). Fixer agent launched for all of these.
  - Deferred to owner (needs live markup): `fix_name` in scrape_events.py mangles "McGregor" to "Mc Gregor" and cannot split "Reinierde Ridder"; fixing changes fighter name keys and needs a migration. Also verify winner detection assumes blue corner listed first on ufc.com.

  - UI review: 4 important (parlay legs revert to PENDING after 7 days; accuracy double counts 0.5 picks; /events/999 shows ErrorState instead of not-found; FightRow fighter B misaligned below md), 6 nits (refresh swaps list for skeletons; label tokens missing font-mono/uppercase; H1 sizes and leftover hard-coded sizes; missing EmptyStates; Skeleton lacks reduced-motion and screen reader text). UI fixer launched.
  - Left for owner (design decisions): FightRow uses ufc-green for favoured % while fight page and critics use teal (owner's own ecd5ff5); fighter tiles scale and shadow on hover, which the spec's card recipe forbids.

  - Scraper fixes done (c417970..9e73ed7, 124 tests): per-fight social replacement, per-source critic replacement, run deadlines (SCRAPER_RUN_DEADLINE / AI_RUN_DEADLINE, 540 s), winner confidence >= 0.51, retry truncated bodies, re-check stat-less fighters after FIGHTER_RECHECK_DAYS, prune dropped fights, renamed events updated in place via new nullable `events.source_url` (added by guarded ALTER in `common.ensure_columns`).
    - Owner action: duplicate events created before this fix are not merged automatically; existing 0.50/0.50 AI rows are not rewritten (accuracy route fix covers them).

  - UI fixes done (e10aadd..32a733a).
- Stage 3: checkpoint written (`docs/CHECKPOINT-2026-12-02.md`), checkpoint commit `670d6b6` (tag push refused by proxy, tag is local only). tsc/lint/build/pytest all green.
- Stage 4 plan written: `docs/superpowers/plans/2026-12-02-feature-expansion.md` (3 iterations, batches of parallel agents with exclusive file ownership).
- Batch 1 launched: 1A, 1B, 1C, 1D, 1E in parallel; 1F waits for 1D's migration runner.
- Batch 1 DONE (f713fc0..690c4ed plus 400-as-not-found fix on event page). Backlog items 1, 2, 4, 5, 6, 7 fixed (3 fixed earlier). Shared migration runner (TS + Python, parity tested, backups before migrating), migrations 0001 to 0004, vitest harness (`npm test`, 62 tests), `src/lib/api.ts` helpers, `e2e/smoke.cjs`, demo extras (364 odds snapshots, 20 fight results, 10 scraper runs). Exit checks: pytest 186, vitest 62, tsc clean, lint 0 errors, build OK, smoke 21/21. Shared DB reseeded, dev server restarted with fast-fail scraper env.
  - Selection key normalisation pinned by 1F: lowercase, collapse whitespace (JS `\s` set), trim, strip trailing ASCII `.` and `!`, trim, prefix `bet:`. Python impl in `scraper/demo_extras/odds.py`.
- Batch 2 launched: 2A to 2F in parallel.
- Batch 2 DONE:
  - 2A odds/value panel (a96ab02..b8cdf97): `/api/odds` GET/POST/DELETE, value panel with model vs market, de-vig (only when sides carry a margin), EV, 1/4 Kelly capped at 5%, line sparkline, manual price entry, bankroll settings in localStorage.
  - 2B critic leaderboard (34b4b92..0610f26): `/api/critics/leaderboard` ranked by Wilson lower bound with AI and CONSENSUS rows; past-event matrix with check/cross; event-switch race fixed.
  - 2C accuracy (b2b977d..44a70d2): `src/lib/accuracy.ts` shared AI pick CTE; `/api/accuracy?detail=1` with Brier, log loss, calibration, baselines; `/accuracy` page with calibration chart; home panel no longer shifts layout.
  - 2D archive (18098a5..8638f76): `/api/events/archive`, `/events` page, past results on FightRow/EventRow; upcoming rendering pixel-identical.
  - 2E freshness (a088a32..bf634ab): scraper_runs recording (best effort), `UFC_RUN_RESULT` line, `/api/status`, navbar LAST SYNC, FreshnessStrip, refresh shows SKIPPED for analyze without a key.
  - 2F scrapers (6651ac9..4f308cf): BetMMA prices stored, consensus moneyline snapshots, whole-token fighter matching, result method/round/time parsing, results pass, stale stats refetch, Reddit UA, praw dropped. pytest 303.
- 2Z integration agent and two independent reviewers (web, scraper) launched.
- 2Z DONE (6f33be0..d051599): navbar PAST/ACCURACY + two-row mobile bar, home PAST EVENTS link, smoke covers 11 pages (33 checks), real README, SETUP and scraper README updated.
- Review of iterations 1 to 2:
  - Web: refresh POST had no same-origin check (CSRF could trigger scrapers and spend API credit); '' (TBA) dates classed as past; stale refresh reset timer; fighter route local-time cutoff; unterminated block comment silently drops migration statements; DNS rebinding bypasses same-origin check; /api/status polled twice. Maths (odds, de-vig, EV, Kelly, Wilson, Brier, calibration) verified correct.
  - Scraper: pruning deleted user manual odds; backup filename race in both migration runners (also caused a flaky test); seed test time columns; No Contest kept old winner; match_fighter regressions on Jr./O'Malley; refresh fallback run row when recorded=false.
  - Two fixer agents launched (web incl. migrate.ts/migrate.py/refresh route; scraper events/critics/seed test).
  - All review findings fixed (56bbad5..e47225d): same-origin + Host allowlist (UFC_ALLOWED_HOSTS) on writes, shared UTC date fragments in src/lib/eventDates.ts (TBA cards upcoming), atomic backup name claim, unterminated comment rejected, one shared /api/status poller, manual odds never pruned, NC/Draw clears winner, Jr./O'Malley matching.
- Iteration 2 exit: pytest 330 (x2, no flake), vitest 227, tsc clean, lint 0 errors, build OK, smoke 35/35. Reseeded, dev server restarted.
  - Open: Python `NEXT_EVENT_SQL` (common.py) and critics 45-day window skip TBA ('') cards; probably fine (no date means nothing to analyse yet), revisit if needed.
- Batch 3 launched: 3A parlay, 3B fighter search/compare, 3C value everywhere, 3E API hardening.
- Batch 3 DONE:
  - 3E API hardening (e8be6a2..991497b): `withErrorHandling` in src/lib/api.ts, consistent `{error}` + no-store on all its routes, 62 validation tests.
  - 3C value (f1bf4da..8422661 + event page wiring): event API latest prices/fair/edge via odds.ts, `/api/value`, TOP VALUE board on home, hero value spot count, EDGE chips on upcoming fight cards.
  - 3A parlay (56611ab..dddeacf): src/lib/parlay.ts parser/grading/conflicts/combine; priced legs, Draw/NC handling, MANUAL legs, contradiction blocking, correlated legs disable Kelly, stake panel via useBankroll.
  - 3B fighters (8b33f76..1c27c74): `/api/fighters/search`, src/lib/fighters.ts (accent fold, height/reach parsing), /fighters search/chips/scope/sort synced to URL, /fighters/compare, TaleOfTheTape inches/age/record/win%/advantages, profile COMPARE and result method.
  - vitest 481.
- 3Z integration agent and batch 3 independent reviewer launched.
- 3Z DONE (a7a679b..a28e9af): all 21 API handlers wrapped in withErrorHandling, smoke 41 checks, README batch 3 features + API conventions, SETUP Turbopack note. vitest 501.
- Iteration 4 started: 4B `scraper/doctor.py` (live selector check, dry-run against a DB copy, fixture capture) agent launched.
- Batch 3 review: 2 important (combined-pick "inverse" priced as complement but graded literally; /api/value double counts moneylines via recommended bets), nits (prototype keys in ?sort=, technical decision graded as distance, void part of combined pick, parlay fold misses non-decomposing letters, conflict model assumes 5 rounds, misplaced doc comment). Fixer launched.
- 4B DONE (394ac18..f2fe447 + d58c1c4): `scraper/doctor.py check|dry-run|capture`. Owner's first live verification step: `python scraper/doctor.py check`, then `dry-run`, then `capture` and commit the fixtures. Also fixed: DuckDuckGo wraps results as `/l/?uddg=` redirects, now decoded (`junkie_article_urls`). pytest 356 + 1 skipped (live fixtures).

## Backlog (app bugs found while seeding, for stage 4)

1. Fight page back link always reads "EVENT": `src/app/events/[eventId]/fights/[fightId]/page.tsx:111` reads `data.event` that the fight API never returns.
2. Main event labelled "MAIN CARD": same page line ~115 assumes `bout_order === 1` is the main event, but it has the highest bout_order.
3. AI pick can show as "not generated": fight API sorts predictions by type and created time only; `scraper/analyze.py` writes winner and loser AI rows in the same second. analyze.py also never fills `method_of_victory`.
4. Refresh progress panel lists 4 steps, `/api/refresh` runs 5 (critic picks missing): `src/app/page.tsx:36,49,77`.
5. Reddit authors rendered `r/<user>` instead of `u/<user>`: `src/components/SocialFeed.tsx:35`.
6. Past events show "COUNTDOWN LIVE" forever: `src/components/CountdownTimer.tsx:20`.
7. Fighter "Recent Fights" mixes upcoming bouts and shows no results: `src/app/api/fighters/[fighterId]/route.ts:29`.
- Batch 3 review fixes DONE (1ab4ef1..cfda9cd): inverses only for single-condition picks, value board counts each moneyline once (event 1 now 14 spots), Object.hasOwn for sort, distance only at final scheduled bell (scheduledRounds: 5 for title or main event else 3), void part of combined pick = MANUAL, parlay letter folding, conflict model uses scheduled rounds. vitest 531, smoke 41/41.
  - Owner decisions: combined pick with a void part is MANUAL even if another part clearly lost (books differ); conflict model ignores technical decisions (errs on blocking).
- Iteration 4 next: 4A bet ledger (plan 3D) and a read-only accessibility audit (axe) in parallel.
- Accessibility audit (axe at 375/1280 on 16 pages + keyboard walkthrough; scripts in /tmp/claude-0/a11y/): 28 items. Biggest: ufc-gray-2 #666 fails AA everywhere (about 1,600 nodes); white on ufc-red small text; no per-page titles; refresh progress not announced and auto-dismissed; focus lost when controls disable or inline editors close; SectionRule titles are spans not headings; reflow at 320px; fixed heights clip with text spacing.
  - Part 1 fixer launched on files not owned by the ledger agent (items 1-6, 8, 11, 12, 14-19, 21-25, 27, 28).
  - Part 2 (after ledger lands): Navbar LAST SYNC disclosure (17), BankrollSettings focus return (7), RecommendedBet focus/Escape and dl structure (7, 20), parlay focus after add/remove/clear (6), parlay live slip summary (9), form error announcements (10), parlay visible labels (26), parlay page title (4), form field border contrast (13, global).
  - Design note for owner: ufc-gray-2 brightened from #666666 to #808080 for contrast; filled red for small text uses a darker red token.
- 4A ledger DONE (20233a9..5fab018): migration 0005 bets/bet_legs, /api/bets (+[id] PATCH/DELETE) with auto-settlement via gradeLeg and CLV vs last snapshot before event start (shared EVENT_START_OFFSET in eventDates.ts), /ledger page with tiles, bankroll curve and bet cards, LogBetDialog + LOG BET on ValuePanel, RecommendedBet, parlay slip, LEDGER nav link, scraper prune guard for fights with bets, demo bets extra (11 bets). vitest 606, pytest 359, smoke 44/44. Shared DB migrated to 0005 (backup in database/backups/).
- A11y part 2 fixer launched on the ledger-agent files (Navbar disclosure, focus return, parlay focus/status/labels, form errors, field borders, dl structure, parlay/ledger titles).
- A11y part 2 DONE (89fb6ee..8bd3007 incl. 3d59bc6, 71d8497, 59048f7, 448769b): field borders, ufc-red-deep for small white-on-red, parlay labels/focus/live slip status, form error alerts, focus return for bankroll settings, RecommendedBet price entry, ledger actions, LAST SYNC disclosure, parlay/ledger titles. axe clean on its pages incl. open states. vitest 614.
- 4C DONE (e8561a5..6b332f8): `scraper/run_all.py` (same steps as Refresh from shared `scraper/steps.json`, origin 'schedule', summary table, exit codes 0/1/2/130, --only/--skip/--dry-run, loads .env.local/.env for cron) and a cross-process lock file `<db>.refresh.lock` honoured by both run_all and /api/refresh (409). Docs for cron and Task Scheduler. Windows paths untested. vitest 625, pytest 380.
- A11y part 1 DONE (4673469..f33573d): axe 1,670 failing nodes to 0 across all audited pages; ufc-gray-2 #808080; ufc-red-deep #c1121f; PageTitle component (MutationObserver keeps the page title ahead of the streamed layout title); refresh status region; headings; reflow at 320; reduced motion; skip link. Note: value board can grow after load below lg because lines now wrap.
- Iteration 4 exit: pytest 380 (+1 skipped) x2, vitest 625, tsc clean, lint clean, build OK, smoke 44/44. Reseeded (11 demo bets), dev server restarted.
- Final round launched: independent review of iteration 4 and a read-only product QA walkthrough (bettor journeys, screenshots, report at /tmp/claude-0/qa/REPORT.md).
- Iteration 4 review: 4 important (REOPEN cannot undo hand grade; no VOID leg grade in UI; run_all interrupt crash exits 1; promoted 3-round co-main graded as 5 rounds so distance bets settle LOST), 3 nits (stale lock break race, relative UFC_DB_PATH, live region repeats/chatter, stale docs). Fixer launched.
- Product QA walkthrough: report saved at `docs/superpowers/progress/qa-report-2026-12-02.md` (14 bugs, 10 suggestions). Iteration 5 will address QA bugs 1 to 11, 13, 14 and suggestions 1, 2, 3, 7, part of 10.
- Iteration 4 review fixes DONE (3f44115..ddcb322 + docs): REOPEN clears hand-graded legs, VOID on GRADE IT, run_all exits 130 on early interrupt, R3 decision of an inferred main event counts as distance, atomic-rename stale lock break, relative UFC_DB_PATH resolved against repo root everywhere, LiveStatus component for repeated announcements. (Fixer hit a usage limit before its docs commit; docs committed by orchestrator after review.)
- Session resumed 2026-12-03 00:40 UTC after a worker restart. Gates: pytest 389 (+1 skipped) x2, vitest 647, tsc clean, lint 0 errors, build OK, smoke 44/44.
- Iteration 5 (QA report) launched: 5A value correctness + /value page + add to parlay; 5B parlay/ledger/critics/freshness/copy; 5C past fight results on the fight page + LOG BET dialog improvements.
- Iteration 5 DONE:
  - 5A (02dbbf5..e6a0709): de-vig only when both sides share source and book within 1 hour; invariant EV <= 0 never shows positive edge (1000-case sweep); CLV excludes manual prices; one edge definition (moneyline recommended bets priced off the moneyline line); rounded edge display everywhere; ADD TO PARLAY (src/lib/slipStore.ts); /value page with filters; hero and TOP VALUE link to it.
  - 5B (5d10bf6..0e0b009): parlay market dedupe, EDGE VS IMPLIED, correlated slip EV/edge greyed, CLEAR SLIP and duplicate slip warning, NO LEGS YET empty state; ledger SETTLED BY HAND and CLV N/A on voids; critics HOW TO READ key, compact chip row on phones, leaderboard keeps UNITS; "5 MIN AGO" ages; seed reasoning and analyze prompt use scheduled rounds.
  - 5C (f1acbb1..ceaee0f): past fight RESULT banner with AI HIT/MISS and critic RIGHT/WRONG, winner highlighted; LOG BET keeps exact decimals, names the fight, live EV/edge/stake, stake and duplicate warnings; "80% WIN PROBABILITY" label.
  - Orchestrator: parlay page reloads the slip on SLIP_CHANGE_EVENT and cross-tab storage events.
- Iteration 5 exit: pytest 398 (+1 skipped), vitest 720, tsc clean, lint 0 errors, build OK, smoke 47/47. Reseeded, dev server restarted.
- Final review of iteration 5 launched. Final checkpoint drafted: docs/CHECKPOINT-2026-12-03.md.
- Final review of iteration 5: invariant, de-vig blocking, CLV, ADD TO PARLAY, slip sync, value counts and a11y all held up. Findings: LOG PARLAY dialog offers Kelly on correlated slips; moneyline recommended cards priced off Claude bet confidence instead of the AI side probability; dialog/parlay edge precision and colours off the shared rule; void bets in AVG CLV; no test for slip sync; one flaky migration parity test. Final fixer launched.
- Final fixes DONE (8933182..9813b04): correlated slips log no model probability and show NO BET; X-to-win cards priced with the AI side probability (fallback labelled CLAUDE BET CONFIDENCE); shared edgeTone/formatEdgePoints in dialog and parlay page; void bets excluded from AVG CLV; smoke checks for slip reload; flaky parity test fixed (baseline rows used datetime('now') with whole-second precision; now a fixed timestamp).
- FINAL gates: pytest 399 (+1 skipped) x2, vitest 730, tsc clean, lint 0 errors, build OK, smoke 49/49. Final checkpoint: docs/CHECKPOINT-2026-12-03.md (code state 9813b04). Loop stopped.
