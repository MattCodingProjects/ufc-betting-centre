"""Demo bet ledger: a few settled and open bets for /ledger.

- Settled: six moneyline singles on the two past events and one two-leg
  moneyline parlay on the older one. Each backs the AI pick about two times
  in three (else the other side), is placed one to four days before the
  event start at the moneyline price recorded then (with a little book-to-
  book noise, so CLV is non-zero), and is graded from fights.winner_id the
  way GET /api/bets grades it. settled_at is a few hours after the event
  start (22:00 UTC on the event date).
- Open: two moneyline singles on event 1, one recommended-bet single on
  event 1 (a 'bet:' selection at its demo price) and a two-leg parlay across
  events 1 and 2, placed in the last day and a half.

Runs after the odds and results extras (ORDER) because it reads their
prices. Every bet has book 'DemoBook'; remove() deletes every bet with a
leg on a demo fight (the fights are deleted next).
"""

from datetime import datetime, time, timedelta, timezone

from demo_extras import sqlite_utc
from selection import normalize_selection

SEED_OFFSET = 4
ORDER = 10

BOOK = "DemoBook"
EVENT_START = time(22, 0)
STAKES = [10, 15, 20, 25, 30, 40, 50]
SETTLED_SINGLES = 6
NOISE = 0.03


def _start(ev):
    return datetime.combine(datetime.fromisoformat(ev["date"]).date(), EVENT_START, timezone.utc)


def _price_at(db, fight_id, selection, when):
    """Last price for the selection recorded at or before `when`, else the first one."""
    row = db.execute(
        """SELECT odds_decimal FROM odds_snapshots WHERE fight_id = ? AND selection = ?
           AND captured_at <= ? ORDER BY captured_at DESC, id DESC LIMIT 1""",
        (fight_id, selection, sqlite_utc(when)),
    ).fetchone()
    if row is None:
        row = db.execute(
            """SELECT odds_decimal FROM odds_snapshots WHERE fight_id = ? AND selection = ?
               ORDER BY captured_at, id LIMIT 1""",
            (fight_id, selection),
        ).fetchone()
    return row[0] if row else None


def _taken(rng, price):
    return max(1.01, round(price * (1 + rng.uniform(-NOISE, NOISE)), 2))


def _side(rng, fight):
    """(fighter, model probability): the AI pick about two times in three."""
    pick = fight["ai_pick"]
    other = fight["b"] if pick is fight["a"] else fight["a"]
    if rng.random() < 0.67:
        return pick, fight["conf"]
    return other, 1 - fight["conf"]


def _insert(db, kind, stake, legs, prob, placed, status="open", settled=None, payout=None, note=None):
    odds = 1.0
    for leg in legs:
        odds *= leg["odds"]
    bet_id = db.execute(
        """INSERT INTO bets (placed_at, kind, stake, odds_decimal, model_probability, status,
           settled_at, payout, note, book) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (sqlite_utc(placed), kind, stake, round(odds, 4), round(prob, 4), status,
         sqlite_utc(settled) if settled else None, payout, note, BOOK),
    ).lastrowid
    for leg in legs:
        db.execute(
            """INSERT INTO bet_legs (bet_id, fight_id, market, selection, label, odds_decimal, status)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (bet_id, leg["fight_id"], leg["market"], leg["selection"], leg["label"], leg["odds"],
             leg.get("status", "open")),
        )
    return bet_id


def _ml_leg(db, rng, fight, fighter, when):
    selection = f"ml:{fighter['id']}"
    price = _price_at(db, fight["id"], selection, when)
    return {"fight_id": fight["id"], "market": "moneyline", "selection": selection,
            "label": fighter["name"], "odds": _taken(rng, price)}


def _graded(db, leg, fighter_id):
    winner = db.execute("SELECT winner_id FROM fights WHERE id = ?", (leg["fight_id"],)).fetchone()[0]
    return {**leg, "status": "won" if winner == fighter_id else "lost"}


def _settle(stake, legs):
    if any(leg["status"] == "lost" for leg in legs):
        return "lost", 0.0
    odds = 1.0
    for leg in legs:
        odds *= leg["odds"]
    return "won", round(stake * odds, 2)


def apply(db, ctx):
    rng = ctx.rng
    past = sorted((ev for ev in ctx.events if ev["kind"] == "past" and ev["analysed"]),
                  key=lambda ev: ev["date"])
    upcoming = [ev for ev in ctx.events if ev["kind"] != "past" and ev["analysed"]]
    bets = 0

    # Settled singles, spread over both past events, oldest event first.
    chosen = []
    for ev in past:
        for fight in rng.sample(ev["fights"], SETTLED_SINGLES // len(past)):
            chosen.append((ev, fight))
    for i, (ev, fight) in enumerate(chosen):
        start = _start(ev)
        placed = start - timedelta(days=rng.randint(1, 4), hours=rng.randint(0, 20))
        fighter, prob = _side(rng, fight)
        leg = _graded(db, _ml_leg(db, rng, fight, fighter, placed), fighter["id"])
        stake = rng.choice(STAKES)
        status, payout = _settle(stake, [leg])
        settled = start + timedelta(hours=3, minutes=10 * i)
        _insert(db, "single", stake, [leg], prob, placed, status, settled, payout)
        bets += 1

    # A settled parlay on the older past event: two AI picks not bet above.
    ev = past[0]
    taken = {f["id"] for e, f in chosen}
    pair = rng.sample([f for f in ev["fights"] if f["id"] not in taken], 2)
    start = _start(ev)
    placed = start - timedelta(days=2, hours=rng.randint(0, 12))
    legs, prob = [], 1.0
    for fight in pair:
        legs.append(_graded(db, _ml_leg(db, rng, fight, fight["ai_pick"], placed), fight["ai_pick"]["id"]))
        prob *= fight["conf"]
    stake = rng.choice(STAKES[:3])
    status, payout = _settle(stake, legs)
    _insert(db, "parlay", stake, legs, prob, placed, status, start + timedelta(hours=4), payout,
            note="Demo parlay")
    bets += 1

    # Open bets on the next card (and one parlay leg on the card after).
    nxt = upcoming[0]
    open_fights = rng.sample(nxt["fights"], 3)
    for fight in open_fights[:2]:
        placed = ctx.now - timedelta(hours=rng.randint(1, 36))
        fighter, prob = _side(rng, fight)
        _insert(db, "single", rng.choice(STAKES), [_ml_leg(db, rng, fight, fighter, placed)], prob, placed)
        bets += 1

    fight = open_fights[2]
    rec = db.execute(
        """SELECT pick, bet_type, confidence FROM recommended_bets
           WHERE fight_id = ? AND bet_type IN ('method', 'rounds') ORDER BY id LIMIT 1""",
        (fight["id"],),
    ).fetchone()
    if rec is not None:
        selection = normalize_selection(rec[0])
        price = _price_at(db, fight["id"], selection, ctx.now)
        if price is not None:
            leg = {"fight_id": fight["id"], "market": rec[1], "selection": selection,
                   "label": rec[0], "odds": price}
            _insert(db, "single", rng.choice(STAKES), [leg], rec[2], ctx.now - timedelta(hours=3))
            bets += 1

    if len(upcoming) > 1:
        placed = ctx.now - timedelta(hours=rng.randint(2, 30))
        legs, prob = [], 1.0
        for ev in upcoming[:2]:
            f = rng.choice([x for x in ev["fights"] if x not in open_fights])
            legs.append(_ml_leg(db, rng, f, f["ai_pick"], placed))
            prob *= f["conf"]
        _insert(db, "parlay", rng.choice(STAKES[:3]), legs, prob, placed)
        bets += 1

    return {"bets": bets}


def remove(db, fight_ids):
    if not fight_ids:
        return {"bets": 0}
    q = ",".join("?" * len(fight_ids))
    bet_ids = [r[0] for r in db.execute(
        f"SELECT DISTINCT bet_id FROM bet_legs WHERE fight_id IN ({q})", fight_ids)]
    if not bet_ids:
        return {"bets": 0}
    b = ",".join("?" * len(bet_ids))
    db.execute(f"DELETE FROM bet_legs WHERE bet_id IN ({b})", bet_ids)
    return {"bets": db.execute(f"DELETE FROM bets WHERE id IN ({b})", bet_ids).rowcount}
