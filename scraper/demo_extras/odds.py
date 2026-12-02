"""Demo odds: moneyline line history, prices for recommended bets, critic prices.

- Every analysed fight gets moneyline snapshots for both sides at open,
  mid and current. Upcoming events are timed relative to now (5 days, 2 days
  and 2 hours ago) so freshness displays look live; past events are timed
  relative to the event start (5 days, 2 days and 2 hours before).
- The market probability of the AI pick is the AI confidence plus Gaussian
  noise (sd 0.07), clamped, drifting a little from open to current. Prices
  carry a 4.5% overround split proportionally over both sides.
- One snapshot per recommended bet at the current time, keyed
  'bet:<normalized pick text>' (see normalize_selection).
- predictions.odds_decimal = round(1 / confidence, 2) for BetDemo critics.

All rows use source 'demo' and book 'DemoBook'.
"""

import re
from datetime import datetime, time, timedelta, timezone

from demo_extras import sqlite_utc

SEED_OFFSET = 1

BOOK = "DemoBook"
OVERROUND = 1.045
NOISE_SD = 0.07
P_MIN, P_MAX = 0.06, 0.94
# Past events start at this UTC time on their date (only used for odds timing).
EVENT_START = time(22, 0)
SNAPSHOT_AGES = (("open", timedelta(days=5)), ("mid", timedelta(days=2)),
                 ("current", timedelta(hours=2)))

BET_MARKETS = {"moneyline": "moneyline", "method": "method", "rounds": "rounds", "parlay": "other"}

# Whitespace exactly as JavaScript's \s and String.prototype.trim() see it, so
# the TS normalizeSelection and this function agree character for character
# (Python's str.split() would also split on \x1c-\x1f and \x85).
_JS_WS = "\t\n\x0b\x0c\r    -     　﻿"
_WS_RUN = re.compile(f"[{_JS_WS}]+")
_TRAILING = re.compile(r"[.!]+$")


def normalize_selection(text):
    """Selection key for a free-text pick.

    Lowercase, collapse whitespace runs to one space, trim, strip trailing
    ASCII '.' and '!' characters, trim again, prefix 'bet:'. Shared vectors:
    scraper/tests/fixtures/selection_normalization.json.
    """
    s = _WS_RUN.sub(" ", text.lower()).strip(" ")
    s = _TRAILING.sub("", s).strip(" ")
    return "bet:" + s


def _clamp(p):
    return min(P_MAX, max(P_MIN, p))


def _price(p):
    return round(1 / (p * OVERROUND), 2)


def _anchor(ev, now):
    """Time the snapshots count back from."""
    if ev["kind"] == "past":
        start = datetime.combine(datetime.fromisoformat(ev["date"]).date(), EVENT_START, timezone.utc)
        return min(start, now)
    return now


def _insert(db, fight_id, market, selection, fighter_id, label, odds, captured):
    db.execute(
        """INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label,
           odds_decimal, source, book, captured_at) VALUES (?, ?, ?, ?, ?, ?, 'demo', ?, ?)""",
        (fight_id, market, selection, fighter_id, label, odds, BOOK, sqlite_utc(captured)),
    )


def apply(db, ctx):
    rng = ctx.rng
    counts = {"odds_snapshots": 0, "critic_prices": 0}
    for ev in ctx.events:
        if not ev["analysed"]:
            continue
        anchor = _anchor(ev, ctx.now)
        for fight in ev["fights"]:
            pick = fight["ai_pick"]
            other = fight["b"] if pick is fight["a"] else fight["a"]
            target = fight["conf"] + rng.gauss(0, NOISE_SD)
            drift = {"open": rng.gauss(0, 0.03), "mid": rng.gauss(0, 0.015), "current": 0.0}
            current_price = {}
            for name, age in SNAPSHOT_AGES:
                p = _clamp(target + drift[name])
                captured = anchor - age
                for side, prob in ((pick, p), (other, 1 - p)):
                    price = _price(prob)
                    _insert(db, fight["id"], "moneyline", f"ml:{side['id']}", side["id"],
                            side["name"], price, captured)
                    counts["odds_snapshots"] += 1
                    current_price[side["id"]] = price

            bets = db.execute(
                "SELECT bet_type, pick, confidence FROM recommended_bets WHERE fight_id = ? ORDER BY id",
                (fight["id"],),
            ).fetchall()
            for bet_type, text, conf in bets:
                if bet_type == "moneyline":
                    # Same price as the pick's current moneyline line.
                    fighter_id, price = pick["id"], current_price[pick["id"]]
                else:
                    fighter_id = pick["id"] if bet_type == "method" else None
                    price = _price(_clamp(conf + rng.gauss(0, NOISE_SD)))
                _insert(db, fight["id"], BET_MARKETS[bet_type], normalize_selection(text),
                        fighter_id, text, price, anchor - SNAPSHOT_AGES[-1][1])
                counts["odds_snapshots"] += 1

    fight_ids = [f["id"] for ev in ctx.events for f in ev["fights"]]
    q = ",".join("?" * len(fight_ids))
    critic_rows = db.execute(
        f"""SELECT id, confidence FROM predictions
            WHERE source_type = 'critic' AND source_name LIKE 'BetDemo:%'
              AND confidence > 0 AND fight_id IN ({q}) ORDER BY id""",
        fight_ids,
    ).fetchall()
    for pred_id, conf in critic_rows:
        db.execute("UPDATE predictions SET odds_decimal = ? WHERE id = ?",
                   (round(1 / conf, 2), pred_id))
    counts["critic_prices"] = len(critic_rows)
    return counts


def remove(db, fight_ids):
    if not fight_ids:
        return {"odds_snapshots": 0}
    q = ",".join("?" * len(fight_ids))
    # Every price on a demo fight goes (manual ones too): the fights are deleted next.
    return {"odds_snapshots": db.execute(
        f"DELETE FROM odds_snapshots WHERE fight_id IN ({q})", fight_ids
    ).rowcount}
