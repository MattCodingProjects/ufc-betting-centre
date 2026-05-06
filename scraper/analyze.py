import sqlite3
import json
import os
from anthropic import Anthropic
from config import DB_PATH, CRITICS


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def generate_predictions():
    """Generate AI predictions for all upcoming fights."""
    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        print("ANTHROPIC_API_KEY not set. Skipping AI analysis.")
        return

    client = Anthropic(api_key=api_key)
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
           JOIN events e ON f.event_id = e.id
           WHERE e.date >= date('now', '-1 day')"""
    ).fetchall()

    print(f"Generating AI analysis for {len(fights)} fights...")

    for fight in fights:
        # Clear old AI predictions for this fight
        db.execute(
            "DELETE FROM predictions WHERE fight_id = ? AND source_type = 'ai'",
            (fight["id"],),
        )
        db.execute("DELETE FROM recommended_bets WHERE fight_id = ?", (fight["id"],))

        analyze_fight(client, db, fight)

    db.commit()
    db.close()


def analyze_fight(client, db, fight):
    """Generate AI prediction for a single fight."""
    fighter_a_stats = format_fighter(fight, "fa")
    fighter_b_stats = format_fighter(fight, "fb")

    prompt = f"""You are an expert MMA analyst. Analyze this upcoming UFC fight and provide your prediction.

FIGHTER A: {fight['fa_name']}
Record: {fight['fa_wins']}-{fight['fa_losses']}-{fight['fa_draws']}
{fighter_a_stats}

FIGHTER B: {fight['fb_name']}
Record: {fight['fb_wins']}-{fight['fb_losses']}-{fight['fb_draws']}
{fighter_b_stats}

Weight Class: {fight['weight_class']}

Respond with a JSON object (no markdown, just raw JSON) with this exact structure:
{{
  "picked_winner": "A" or "B",
  "winner_confidence": 0.50 to 0.99,
  "loser_confidence": 0.01 to 0.50,
  "analysis": "Full fight analysis covering striking, grappling, cardio, recent form, stylistic matchup, and key factors. 3-5 paragraphs.",
  "recommended_bets": [
    {{
      "bet_type": "moneyline" or "method" or "rounds" or "parlay",
      "pick": "description of the bet",
      "reasoning": "why this bet makes sense",
      "confidence": 0.50 to 0.99
    }}
  ]
}}

Include 2-4 recommended bets. Be specific and analytical. The confidence values for both fighters must sum to 1.0."""

    print(f"  Analyzing: {fight['fa_name']} vs {fight['fb_name']}...")

    try:
        response = client.messages.create(
            model="claude-sonnet-4-20250514",
            max_tokens=2000,
            messages=[{"role": "user", "content": prompt}],
        )

        text = response.content[0].text.strip()
        # Try to extract JSON if wrapped in markdown
        if text.startswith("```"):
            text = text.split("```")[1]
            if text.startswith("json"):
                text = text[4:]
            text = text.strip()

        result = json.loads(text)
    except Exception as e:
        print(f"  AI analysis failed: {e}")
        return

    # Determine winner
    winner_id = fight["fa_id"] if result["picked_winner"] == "A" else fight["fb_id"]
    loser_id = fight["fb_id"] if result["picked_winner"] == "A" else fight["fa_id"]

    # Insert predictions (one for winner, one for loser)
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

    # Insert recommended bets
    for bet in result.get("recommended_bets", []):
        db.execute(
            """INSERT INTO recommended_bets (fight_id, bet_type, pick, reasoning, confidence)
               VALUES (?, ?, ?, ?, ?)""",
            (
                fight["id"],
                bet["bet_type"],
                bet["pick"],
                bet["reasoning"],
                bet["confidence"],
            ),
        )

    print(f"  Done: picked {fight['fa_name'] if result['picked_winner'] == 'A' else fight['fb_name']}")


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
    generate_predictions()
