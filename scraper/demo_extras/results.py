"""Demo fight results: method, round, time and detail for past demo fights.

Winners come from the core seed (fights.winner_id) and are never changed
here. When the AI picked the winner, the method matches the AI's method 60%
of the time; otherwise it is drawn at random. Decisions end in round 3
(round 5 for the main event) at 5:00; finishes land in rounds 1 to 3 at a
random time. Each fight draws from its own random.Random seeded from the
extra's seed and the fight id, so results do not depend on card order.
"""

import random

SEED_OFFSET = 2

METHODS = ["KO/TKO", "Submission", "Decision"]
# Rough UFC split of finishes and decisions, used when the AI method is not reused.
METHOD_WEIGHTS = [0.32, 0.2, 0.48]
AI_METHOD_MATCH = 0.6

KO_DETAILS = ["Punches", "Punch", "Head kick", "Elbows", "Knee", "Body kick", "Ground and pound"]
SUB_DETAILS = [
    "Rear-naked choke", "Guillotine choke", "Arm-triangle choke", "Armbar",
    "Triangle choke", "D'Arce choke", "Kimura", "Heel hook",
]
DECISION_KINDS = ["Unanimous"] * 6 + ["Split"] * 2 + ["Majority"]


def _scorecards(rng, kind, rounds):
    """Three judges' cards for the winner, consistent with the decision kind."""
    def win_card():
        # All rounds 10-9: the winner of the card took more than half of them.
        won = rng.randint(rounds // 2 + 1, rounds)
        return (10 * won + 9 * (rounds - won), 9 * won + 10 * (rounds - won))

    if kind == "Unanimous":
        cards = [win_card() for _ in range(3)]
    elif kind == "Split":
        lost = win_card()
        cards = [win_card(), (lost[1], lost[0]), win_card()]
    else:  # Majority: two cards for the winner, one even (a 10-8 round)
        even = 10 * rounds - (rounds + 1) // 2
        cards = [win_card(), win_card(), (even, even)]
    return ", ".join(f"{a}-{b}" for a, b in cards)


def _result(rng, method, main_event):
    if method == "Decision":
        rounds = 5 if main_event else 3
        kind = rng.choice(DECISION_KINDS)
        return rounds, "5:00", f"{kind} Decision ({_scorecards(rng, kind, rounds)})"
    rnd = rng.randint(1, 3)
    secs = rng.randint(10, 299)
    detail = rng.choice(KO_DETAILS if method == "KO/TKO" else SUB_DETAILS)
    return rnd, f"{secs // 60}:{secs % 60:02d}", detail


def apply(db, ctx):
    base = ctx.rng.getrandbits(32)
    updated = 0
    for ev in ctx.events:
        if ev["kind"] != "past":
            continue
        top = max(f["order"] for f in ev["fights"])
        for fight in ev["fights"]:
            winner_id = db.execute(
                "SELECT winner_id FROM fights WHERE id = ?", (fight["id"],)
            ).fetchone()[0]
            if winner_id is None:
                continue
            rng = random.Random(base * 1000 + fight["id"])
            ai = fight.get("ai_pick")
            if ai is not None and ai["id"] == winner_id and rng.random() < AI_METHOD_MATCH:
                method = fight["method"]
            else:
                method = rng.choices(METHODS, METHOD_WEIGHTS)[0]
            rnd, clock, detail = _result(rng, method, fight["order"] == top)
            db.execute(
                """UPDATE fights SET result_method = ?, result_round = ?, result_time = ?,
                   result_detail = ? WHERE id = ?""",
                (method, rnd, clock, detail, fight["id"]),
            )
            updated += 1
    return {"fight_results": updated}


def remove(db, fight_ids):
    if not fight_ids:
        return {"fight_results": 0}
    q = ",".join("?" * len(fight_ids))
    return {"fight_results": db.execute(
        f"""UPDATE fights SET result_method = NULL, result_round = NULL, result_time = NULL,
            result_detail = NULL WHERE id IN ({q}) AND result_method IS NOT NULL""",
        fight_ids,
    ).rowcount}
