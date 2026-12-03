"""Generate Claude predictions and recommended bets for the next event's fights.

For every fight it writes two predictions rows with source_type='ai':
  * the winner row: picked fighter, confidence >= 0.51, method_of_victory and
    the written analysis;
  * the loser row: the other fighter, 1 - confidence (<= 0.49), no method or
    reasoning. The strict split matters: the accuracy route counts 'ai' rows
    with confidence >= 0.5, so a 0.50/0.50 pair would count one fight twice.
The fight page takes the first 'ai' row of
"ORDER BY source_type ASC, created_at DESC", so the winner row is stamped one
second after the loser row (the same convention seed_demo.py uses). The
pair and the fight's recommended_bets are replaced in one transaction only
after a valid answer arrives, so a failed call keeps the previous analysis.

Environment:
  ANTHROPIC_API_KEY      required (without credentials, or with no fights, the run
                         is recorded as 'skipped' and still exits 0)
  UFC_AI_MODEL           model id, default claude-opus-5-5
  UFC_AI_EFFORT          low | medium | high | xhigh | max, default medium
  UFC_AI_CONCURRENCY     parallel requests, default 3
  AI_RUN_DEADLINE        seconds the whole run may take, default 540 (config.py);
                         at the deadline unfinished calls are cancelled, fights
                         already saved stay saved, the others keep their
                         previous analysis
"""

import asyncio
import json
import logging
import os
import sys
from datetime import datetime, timedelta, timezone

import config
from common import NEXT_EVENT_SQL, RunStats, atomic, get_db, setup_logging

log = logging.getLogger("scraper.analyze")

DEFAULT_MODEL = "claude-opus-5-5"
MODEL = os.environ.get("UFC_AI_MODEL", DEFAULT_MODEL)
EFFORT = os.environ.get("UFC_AI_EFFORT", "medium")
CONCURRENCY = max(1, int(os.environ.get("UFC_AI_CONCURRENCY", "3")))
MAX_TOKENS = 16000
# Per-request bound for the SDK (seconds) and its own retries on 429/5xx and
# connection errors. With the run deadline this keeps one slow request from
# eating the refresh route's 600 s step budget.
API_TIMEOUT = 120.0
API_MAX_RETRIES = 2

SOURCE_NAME = "Claude AI"
# Strictly above 0.5 so only the winner row passes the accuracy route's
# "confidence >= 0.5" filter (src/app/api/accuracy/route.ts).
MIN_WINNER_CONFIDENCE = 0.51
METHODS = ("KO/TKO", "Submission", "Decision")
BET_TYPES = ("moneyline", "method", "rounds", "parlay")

# Structured output schema: the API guarantees the reply parses and matches
# it. Numeric ranges are not expressible there, so normalize_result() checks
# and clamps them.
RESULT_SCHEMA = {
    "type": "object",
    "properties": {
        "picked_winner": {"type": "string", "enum": ["A", "B"]},
        "winner_confidence": {"type": "number"},
        "method_of_victory": {"type": "string", "enum": list(METHODS)},
        "analysis": {"type": "string"},
        "recommended_bets": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "bet_type": {"type": "string", "enum": list(BET_TYPES)},
                    "pick": {"type": "string"},
                    "reasoning": {"type": "string"},
                    "confidence": {"type": "number"},
                },
                "required": ["bet_type", "pick", "reasoning", "confidence"],
                "additionalProperties": False,
            },
        },
    },
    "required": [
        "picked_winner", "winner_confidence", "method_of_victory",
        "analysis", "recommended_bets",
    ],
    "additionalProperties": False,
}

# Scheduled length: 5 rounds for a title bout (weight class says "Title") or
# the main event (top bout_order of the card), else 3. Same rule as
# scheduledRoundsSql() in src/lib/parlay.ts and seed_demo.scheduled_rounds().
FIGHTS_SQL = f"""
SELECT f.id, f.weight_class, f.bout_order,
    (CASE WHEN f.weight_class LIKE '%title%' THEN 1 ELSE 0 END) AS title_bout,
    (CASE WHEN f.bout_order > 0 AND f.bout_order =
        (SELECT MAX(sr.bout_order) FROM fights sr WHERE sr.event_id = f.event_id)
      THEN 1 ELSE 0 END) AS main_event,
    fa.id as fa_id, fa.name as fa_name, fa.record_wins as fa_wins,
    fa.record_losses as fa_losses, fa.record_draws as fa_draws,
    fa.height as fa_height, fa.reach as fa_reach, fa.stance as fa_stance,
    fa.sig_strikes_per_min as fa_sspm, fa.striking_accuracy as fa_sacc,
    fa.takedown_avg as fa_td, fa.takedown_accuracy as fa_tdacc,
    fa.takedown_defense as fa_tddef, fa.submission_avg as fa_sub,
    fb.id as fb_id, fb.name as fb_name, fb.record_wins as fb_wins,
    fb.record_losses as fb_losses, fb.record_draws as fb_draws,
    fb.height as fb_height, fb.reach as fb_reach, fb.stance as fb_stance,
    fb.sig_strikes_per_min as fb_sspm, fb.striking_accuracy as fb_sacc,
    fb.takedown_avg as fb_td, fb.takedown_accuracy as fb_tdacc,
    fb.takedown_defense as fb_tddef, fb.submission_avg as fb_sub
FROM fights f
JOIN fighters fa ON f.fighter_a_id = fa.id
JOIN fighters fb ON f.fighter_b_id = fb.id
WHERE f.event_id = ({NEXT_EVENT_SQL})
ORDER BY f.bout_order DESC, f.id ASC
"""


# RunStats.skip_reason values (stored in scraper_runs.message; the refresh
# panel shows "SKIPPED · NO API KEY" / "SKIPPED · NO FIGHTS").
SKIP_NO_API_KEY = "ANTHROPIC_API_KEY not set"
SKIP_NO_FIGHTS = "no fights for the next event"


class AnalysisError(Exception):
    pass


# ---------------------------------------------------------------------------
# Prompt and result handling (pure)
# ---------------------------------------------------------------------------


def format_fighter(fight, prefix):
    """Format fighter stats for the prompt."""
    labels = [
        ("height", "Height: {}"),
        ("reach", "Reach: {}"),
        ("stance", "Stance: {}"),
        ("sspm", "Sig. Strikes/Min: {}"),
        ("sacc", "Striking Accuracy: {}%"),
        ("td", "Takedown Avg: {}"),
        ("tdacc", "Takedown Accuracy: {}%"),
        ("tddef", "Takedown Defense: {}%"),
        ("sub", "Submission Avg: {}"),
    ]
    parts = [fmt.format(fight[f"{prefix}_{key}"]) for key, fmt in labels if fight[f"{prefix}_{key}"]]
    return "\n".join(parts) if parts else "No detailed stats available"


def _field(fight, key, default=None):
    """fight[key] for a sqlite3.Row or a dict, or default when it has no such key."""
    try:
        return fight[key] if key in fight.keys() else default
    except (AttributeError, TypeError):
        return default


def scheduled_length(fight):
    """(rounds, description) of a fight: 5 for a title fight or the main event, else 3.

    Uses the title_bout / main_event columns of FIGHTS_SQL; without them a
    weight class containing "title" still counts as a title fight.
    """
    title = bool(_field(fight, "title_bout")) or "title" in str(_field(fight, "weight_class") or "").lower()
    if title:
        return 5, "5 rounds (title fight)"
    if _field(fight, "main_event"):
        return 5, "5 rounds (main event)"
    return 3, "3 rounds"


def build_prompt(fight):
    rounds, length = scheduled_length(fight)
    other = 3 if rounds == 5 else 5
    return f"""You are a sharp MMA handicapper. Analyze this fight using ONLY the stats provided. Do not invent stats.

FIGHTER A: {fight['fa_name']}
Record: {fight['fa_wins']}-{fight['fa_losses']}-{fight['fa_draws']}
{format_fighter(fight, "fa")}

FIGHTER B: {fight['fb_name']}
Record: {fight['fb_wins']}-{fight['fb_losses']}-{fight['fb_draws']}
{format_fighter(fight, "fb")}

Weight Class: {fight['weight_class']}
Scheduled Length: {length}

RULES FOR YOUR ANALYSIS:
- Reference specific stats when making claims (e.g. "Fighter A lands 6.04 sig strikes per min vs Fighter B's 4.04").
- If stats are missing, say so rather than guessing.
- Be conservative with confidence. A 60-40 fight is genuinely close. Only go above 0.70 for massive mismatches.
- Consider stylistic matchups: striker vs grappler, pressure vs counter, etc.
- This fight is scheduled for {rounds} rounds of 5 minutes. Reason about pace, cardio and output over {rounds} rounds, and set rounds bets against that length ("goes the distance" means all {rounds} rounds). Never describe it as a {other}-round fight.
- Pick the single most likely method of victory for your picked winner: "KO/TKO", "Submission" or "Decision".
- For recommended bets, think about VALUE not just who wins. A -500 favorite has no value on moneyline.

Fill in the response fields:
- picked_winner: "A" or "B".
- winner_confidence: probability your pick wins, between 0.51 and 0.95.
- method_of_victory: how your picked winner most likely wins.
- analysis: 2-3 paragraphs referencing actual stats, specific about WHY one fighter has the edge.
- recommended_bets: 2-3 bets, each with bet_type ("moneyline", "method", "rounds" or "parlay"), the specific pick, stat-backed reasoning and a confidence between 0.50 and 0.85."""


def _clamp(value, low, high):
    return max(low, min(high, float(value)))


def normalize_result(raw):
    """Validate a model answer and clamp its numbers into the allowed bands.

    Returns {picked_winner, winner_confidence, loser_confidence,
    method_of_victory, analysis, recommended_bets}. Raises AnalysisError if
    a required field is missing or unusable. Bets with an unknown type or
    missing text are dropped.
    """
    if not isinstance(raw, dict):
        raise AnalysisError("answer is not a JSON object")
    picked = str(raw.get("picked_winner", "")).strip().upper()
    if picked not in ("A", "B"):
        raise AnalysisError(f"picked_winner must be 'A' or 'B', got {raw.get('picked_winner')!r}")
    try:
        winner_conf = round(_clamp(raw["winner_confidence"], MIN_WINNER_CONFIDENCE, 0.95), 4)
    except (KeyError, TypeError, ValueError) as e:
        raise AnalysisError(f"bad winner_confidence: {e}") from e
    analysis = str(raw.get("analysis") or "").strip()
    if not analysis:
        raise AnalysisError("empty analysis")

    method = str(raw.get("method_of_victory") or "").strip()
    canonical = {m.lower(): m for m in METHODS}
    canonical.update({"ko": "KO/TKO", "tko": "KO/TKO", "sub": "Submission", "dec": "Decision"})
    method = canonical.get(method.lower())  # None when unknown: column stays NULL

    bets = []
    for bet in raw.get("recommended_bets") or []:
        if not isinstance(bet, dict):
            continue
        bet_type = str(bet.get("bet_type") or "").lower().strip()
        pick = str(bet.get("pick") or "").strip()
        reasoning = str(bet.get("reasoning") or "").strip()
        if bet_type not in BET_TYPES or not pick or not reasoning:
            log.debug("dropping unusable bet %r", bet)
            continue
        try:
            conf = round(_clamp(bet.get("confidence", 0.5), 0.0, 1.0), 4)
        except (TypeError, ValueError):
            conf = 0.5
        bets.append({"bet_type": bet_type, "pick": pick, "reasoning": reasoning, "confidence": conf})

    return {
        "picked_winner": picked,
        "winner_confidence": winner_conf,
        "loser_confidence": round(1 - winner_conf, 4),
        "method_of_victory": method,
        "analysis": analysis,
        "recommended_bets": bets,
    }


def extract_json_text(response):
    """Return the text of the reply, checking stop_reason first."""
    stop = getattr(response, "stop_reason", None)
    if stop == "refusal":
        details = getattr(response, "stop_details", None)
        category = getattr(details, "category", None) if details else None
        raise AnalysisError(f"model declined (refusal, category={category})")
    if stop == "max_tokens":
        raise AnalysisError("reply hit max_tokens before finishing")
    for block in response.content:
        if getattr(block, "type", None) == "text" and block.text.strip():
            return block.text.strip()
    raise AnalysisError(f"no text block in reply (stop_reason={stop})")


def parse_reply_text(text):
    text = text.strip()
    if text.startswith("```"):  # defensive: structured outputs should not fence
        text = text.strip("`")
        if text.lower().startswith("json"):
            text = text[4:]
    try:
        return json.loads(text)
    except json.JSONDecodeError as e:
        raise AnalysisError(f"reply is not valid JSON: {e}") from e


# ---------------------------------------------------------------------------
# DB
# ---------------------------------------------------------------------------


def _ts(dt):
    return dt.strftime("%Y-%m-%d %H:%M:%S")


def save_prediction(db, fight, result, now=None):
    """Replace the fight's AI predictions and recommended bets atomically."""
    now = now or datetime.now(timezone.utc)
    a_wins = result["picked_winner"] == "A"
    winner_id = fight["fa_id"] if a_wins else fight["fb_id"]
    loser_id = fight["fb_id"] if a_wins else fight["fa_id"]

    with atomic(db):
        db.execute(
            "DELETE FROM predictions WHERE fight_id = ? AND source_type = 'ai'", (fight["id"],)
        )
        db.execute("DELETE FROM recommended_bets WHERE fight_id = ?", (fight["id"],))
        # Loser first and one second earlier: the winner row is unambiguously
        # the newest 'ai' row for the fight.
        db.execute(
            """INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id,
                                        confidence, method_of_victory, reasoning, created_at)
               VALUES (?, 'ai', ?, ?, ?, NULL, NULL, ?)""",
            (fight["id"], SOURCE_NAME, loser_id, result["loser_confidence"],
             _ts(now - timedelta(seconds=1))),
        )
        db.execute(
            """INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id,
                                        confidence, method_of_victory, reasoning, created_at)
               VALUES (?, 'ai', ?, ?, ?, ?, ?, ?)""",
            (fight["id"], SOURCE_NAME, winner_id, result["winner_confidence"],
             result["method_of_victory"], result["analysis"], _ts(now)),
        )
        for bet in result["recommended_bets"]:
            db.execute(
                """INSERT INTO recommended_bets (fight_id, bet_type, pick, reasoning, confidence)
                   VALUES (?, ?, ?, ?, ?)""",
                (fight["id"], bet["bet_type"], bet["pick"], bet["reasoning"], bet["confidence"]),
            )


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------


async def call_claude(client, fight, model=None, effort=None):
    """Ask Claude for one fight. Returns the normalized result dict."""
    response = await client.beta.messages.create(
        model=model or MODEL,
        max_tokens=MAX_TOKENS,
        messages=[{"role": "user", "content": build_prompt(fight)}],
        output_config={
            "effort": effort or EFFORT,
            "format": {"type": "json_schema", "schema": RESULT_SCHEMA},
        },
        # Server-side fallback: if the model declines for policy reasons the
        # API retries on its default fallback model inside the same call. On
        # models without fallback support the request simply runs as-is.
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
    )
    return normalize_result(parse_reply_text(extract_json_text(response)))


async def analyze_fights(db, client, fights, stats, concurrency=CONCURRENCY):
    sem = asyncio.Semaphore(concurrency)

    async def one(fight):
        label = f"{fight['fa_name']} vs {fight['fb_name']}"
        async with sem:
            log.info("Analyzing: %s", label)
            try:
                result = await call_claude(client, fight)
            except Exception as e:  # SDK errors already went through its retries
                log.error("Failed: %s: %s: %s", label, type(e).__name__, e)
                stats.record("failed")
                return
        try:
            save_prediction(db, fight, result)
        except Exception:
            log.exception("Failed to save: %s", label)
            stats.record("failed")
            return
        stats.record("updated")
        winner = fight["fa_name"] if result["picked_winner"] == "A" else fight["fb_name"]
        log.info(
            "Done: %s -> %s by %s (%.0f%%)",
            label, winner, result["method_of_victory"] or "?", result["winner_confidence"] * 100,
        )

    await asyncio.gather(*(one(f) for f in fights))


async def generate_predictions(db=None, client=None, deadline=None):
    """Analyse the next event's fights. `deadline` (seconds, default
    config.AI_RUN_DEADLINE, 0 for none) bounds the whole run."""
    stats = RunStats("analyze")
    deadline = config.AI_RUN_DEADLINE if deadline is None else deadline
    own_client = client is None
    if own_client:
        if not (os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN")):
            log.warning("ANTHROPIC_API_KEY not set. Skipping AI analysis.")
            stats.skip_reason = SKIP_NO_API_KEY
            return stats
        from anthropic import AsyncAnthropic

        client = AsyncAnthropic(timeout=API_TIMEOUT, max_retries=API_MAX_RETRIES)

    own_db = db is None
    db = db or get_db()
    try:
        fights = db.execute(FIGHTS_SQL).fetchall()
        if not fights:
            log.warning("No fights found for the next event. Skipping AI analysis.")
            stats.skip_reason = SKIP_NO_FIGHTS
            return stats
        log.info(
            "Generating AI analysis for %d fights (model=%s, effort=%s, concurrency=%d)",
            len(fights), MODEL, EFFORT, CONCURRENCY,
        )
        try:
            async with asyncio.timeout(deadline if deadline and deadline > 0 else None):
                await analyze_fights(db, client, fights, stats)
        except TimeoutError:
            # Each fight is saved in its own transaction as soon as its answer
            # arrives, so everything finished before the deadline is kept.
            unfinished = len(fights) - (stats.updated + stats.failed)
            log.error(
                "Run deadline of %.0fs reached; %d fight(s) not analysed keep their "
                "previous analysis", deadline, unfinished,
            )
            stats.notes.append(f"run deadline reached; {unfinished} fight(s) not analysed")
            for _ in range(unfinished):
                stats.record("failed")
    finally:
        if own_db:
            db.close()
        if own_client:
            await client.close()
    return stats


def main():
    setup_logging()
    stats = asyncio.run(generate_predictions())
    return stats.finish(log)


if __name__ == "__main__":
    sys.exit(main())
