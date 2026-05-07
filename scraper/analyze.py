import sqlite3
import asyncio
import json
import os
from anthropic import AsyncAnthropic
from config import DB_PATH


def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


async def generate_predictions():
    """Generate AI predictions for all upcoming fights."""
    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        print("ANTHROPIC_API_KEY not set. Skipping AI analysis.")
        return

    client = AsyncAnthropic(api_key=api_key)
    db = get_db()

    fights = db.execute(
        """SELECT f.id, f.weight_class,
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
           WHERE f.event_id = (
               SELECT id FROM events WHERE date >= date('now', '-1 day')
               ORDER BY date ASC LIMIT 1
           )"""
    ).fetchall()

    print(f"Generating AI analysis for {len(fights)} fights (parallel)...")

    # Clear old predictions
    for fight in fights:
        db.execute(
            "DELETE FROM predictions WHERE fight_id = ? AND source_type = 'ai'",
            (fight["id"],),
        )
        db.execute("DELETE FROM recommended_bets WHERE fight_id = ?", (fight["id"],))
    db.commit()

    # Run API calls in parallel (batches of 3 to avoid rate limits with Sonnet)
    for i in range(0, len(fights), 3):
        batch = fights[i : i + 3]
        results = await asyncio.gather(
            *[call_claude(client, fight) for fight in batch],
            return_exceptions=True,
        )
        failed = []
        for fight, result in zip(batch, results):
            if isinstance(result, Exception):
                print(f"  Failed: {fight['fa_name']} vs {fight['fb_name']}: {result}")
                failed.append(fight)
                continue
            if result:
                save_prediction(db, fight, result)
        db.commit()

        # Retry failed ones individually
        for fight in failed:
            await asyncio.sleep(2)
            try:
                result = await call_claude(client, fight)
                if result:
                    save_prediction(db, fight, result)
                    db.commit()
            except Exception as e:
                print(f"  Retry also failed: {fight['fa_name']} vs {fight['fb_name']}: {e}")

        print(f"  Batch {i // 3 + 1} done ({len(batch)} fights)")

    db.close()
    print("Done generating predictions.")


async def call_claude(client, fight):
    """Call Claude API for a single fight analysis."""
    fighter_a_stats = format_fighter(fight, "fa")
    fighter_b_stats = format_fighter(fight, "fb")

    prompt = f"""You are a sharp MMA handicapper. Analyze this fight using ONLY the stats provided. Do not invent stats.

FIGHTER A: {fight['fa_name']}
Record: {fight['fa_wins']}-{fight['fa_losses']}-{fight['fa_draws']}
{fighter_a_stats}

FIGHTER B: {fight['fb_name']}
Record: {fight['fb_wins']}-{fight['fb_losses']}-{fight['fb_draws']}
{fighter_b_stats}

Weight Class: {fight['weight_class']}

RULES FOR YOUR ANALYSIS:
- Reference specific stats when making claims (e.g. "Fighter A lands 6.04 sig strikes per min vs Fighter B's 4.04")
- If stats are missing, say so rather than guessing
- Be conservative with confidence. A 60-40 fight is genuinely close. Only go above 70% for massive mismatches.
- Consider stylistic matchups: striker vs grappler, pressure vs counter, etc.
- Consider the method most likely to lead to victory based on the stats
- For recommended bets, think about VALUE not just who wins. A -500 favorite has no value on moneyline.

Respond with raw JSON (no markdown):
{{
  "picked_winner": "A" or "B",
  "winner_confidence": 0.50 to 0.95,
  "loser_confidence": 0.05 to 0.50,
  "analysis": "2-3 paragraphs referencing actual stats. Be specific about WHY one fighter has the edge.",
  "recommended_bets": [
    {{
      "bet_type": "moneyline" or "method" or "rounds" or "parlay",
      "pick": "the specific bet",
      "reasoning": "stat-backed reasoning for this bet",
      "confidence": 0.50 to 0.85
    }}
  ]
}}

Confidence values must sum to 1.0. Include 2-3 recommended bets."""

    print(f"  Analyzing: {fight['fa_name']} vs {fight['fb_name']}...")

    response = await client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=1500,
        messages=[{"role": "user", "content": prompt}],
    )

    text = response.content[0].text.strip()
    if text.startswith("```"):
        text = text.split("```")[1]
        if text.startswith("json"):
            text = text[4:]
        text = text.strip()

    return json.loads(text)


def save_prediction(db, fight, result):
    """Save a prediction result to the database."""
    winner_id = fight["fa_id"] if result["picked_winner"] == "A" else fight["fb_id"]
    loser_id = fight["fb_id"] if result["picked_winner"] == "A" else fight["fa_id"]

    db.execute(
        """INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id, confidence, reasoning)
           VALUES (?, 'ai', 'Claude AI', ?, ?, ?)""",
        (fight["id"], winner_id, result["winner_confidence"], result["analysis"]),
    )
    db.execute(
        """INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id, confidence, reasoning)
           VALUES (?, 'ai', 'Claude AI', ?, ?, NULL)""",
        (fight["id"], loser_id, result["loser_confidence"]),
    )

    allowed_bet_types = {"moneyline", "method", "rounds", "parlay"}
    for bet in result.get("recommended_bets", []):
        bet_type = bet.get("bet_type", "").lower().strip()
        if bet_type not in allowed_bet_types:
            print(f"  Skipping unsupported bet_type '{bet.get('bet_type')}' for {fight['fa_name']} vs {fight['fb_name']}")
            continue
        db.execute(
            """INSERT INTO recommended_bets (fight_id, bet_type, pick, reasoning, confidence)
               VALUES (?, ?, ?, ?, ?)""",
            (
                fight["id"],
                bet_type,
                bet["pick"],
                bet["reasoning"],
                bet["confidence"],
            ),
        )

    winner_name = fight["fa_name"] if result["picked_winner"] == "A" else fight["fb_name"]
    print(f"  Done: {fight['fa_name']} vs {fight['fb_name']} -> {winner_name}")


def format_fighter(fight, prefix):
    """Format fighter stats for the prompt."""
    parts = []
    if fight[f"{prefix}_height"]:
        parts.append(f"Height: {fight[f'{prefix}_height']}")
    if fight[f"{prefix}_reach"]:
        parts.append(f"Reach: {fight[f'{prefix}_reach']}")
    if fight[f"{prefix}_stance"]:
        parts.append(f"Stance: {fight[f'{prefix}_stance']}")
    if fight[f"{prefix}_sspm"]:
        parts.append(f"Sig. Strikes/Min: {fight[f'{prefix}_sspm']}")
    if fight[f"{prefix}_sacc"]:
        parts.append(f"Striking Accuracy: {fight[f'{prefix}_sacc']}%")
    if fight[f"{prefix}_td"]:
        parts.append(f"Takedown Avg: {fight[f'{prefix}_td']}")
    if fight[f"{prefix}_tdacc"]:
        parts.append(f"Takedown Accuracy: {fight[f'{prefix}_tdacc']}%")
    if fight[f"{prefix}_tddef"]:
        parts.append(f"Takedown Defense: {fight[f'{prefix}_tddef']}%")
    if fight[f"{prefix}_sub"]:
        parts.append(f"Submission Avg: {fight[f'{prefix}_sub']}")
    return "\n".join(parts) if parts else "No detailed stats available"


if __name__ == "__main__":
    asyncio.run(generate_predictions())
