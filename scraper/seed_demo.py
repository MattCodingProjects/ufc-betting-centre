"""Offline demo seed for the UFC Betting Centre.

Creates database/ufc.db from database/schema.sql (if needed) and fills every
table the UI reads with clearly fictional demo data: events named "Demo ...",
invented fighters, invented critics and invented social posts. Nothing here is
real fight data. Use it when the scraper target sites are unreachable (CI,
sandboxes, offline dev) so the pages render with content.

Usage:
    python3 scraper/seed_demo.py           # seed if no demo rows exist yet
    python3 scraper/seed_demo.py --reset   # delete demo rows, then seed fresh
    python3 scraper/seed_demo.py --remove  # delete demo rows only

Event dates are relative to today (UTC), so re-run with --reset when the
upcoming events drift into the past. Stdlib only.

After the core seed, the extras in scraper/demo_extras/ add odds snapshots,
fight results (method, round, time) and scraper run history. Each extra draws
from its own random.Random(SEED + k), so the core demo data (ids, AI picks,
winners) is the same with or without them. The connection applies
database/migrations (scraper/migrate.py) first, so those tables exist.
"""

import argparse
import os
import random
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

SCRAPER_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRAPER_DIR not in sys.path:
    sys.path.insert(0, SCRAPER_DIR)

from demo_extras import load_extras  # noqa: E402
from migrate import apply_migrations  # noqa: E402

ROOT = os.path.abspath(os.path.join(SCRAPER_DIR, ".."))
# UFC_DB_PATH lets tests seed a temporary database instead of the real one.
DB_PATH = os.environ.get("UFC_DB_PATH", os.path.join(ROOT, "database", "ufc.db"))
SCHEMA_PATH = os.path.join(ROOT, "database", "schema.sql")

SEED = 20261202

# Every demo event name starts with this prefix; --reset/--remove key off it.
DEMO_PREFIX = "Demo "

# ---------------------------------------------------------------------------
# Static demo vocabulary (all invented)
# ---------------------------------------------------------------------------

MALE_FIRST = [
    "Aldric", "Bastian", "Caspian", "Dorian", "Emeric", "Fabian", "Gideon",
    "Hollis", "Ignatius", "Jarek", "Kasimir", "Leander", "Mattias", "Nikolai",
    "Osric", "Percival", "Quentin", "Rafferty", "Severin", "Thaddeus",
    "Ulric", "Valen", "Wendell", "Xander", "Yorick", "Zoltan", "Anselm",
    "Benedek", "Cyprian", "Desmond", "Evander", "Florian", "Gustav", "Horatio",
    "Isidor", "Jovan", "Konrad", "Lucan", "Marek", "Nestor",
]
FEMALE_FIRST = [
    "Anneliese", "Brisa", "Coralie", "Dagny", "Elowen", "Fenna", "Greer",
    "Henrike", "Isolde", "Junia", "Katriel", "Liesl", "Maren", "Nerys",
    "Odette", "Perpetua", "Quilla", "Rosalind", "Sabine", "Tamsin",
]
SURNAMES = [
    "Ashcombe", "Brightwater", "Calloway-Reyes", "Dunmore", "Everhart",
    "Falkenrath", "Greystone", "Halvorsen", "Ironwood", "Jandreau",
    "Kestrelli", "Lindqvist", "Marchetti-Vale", "Northcott", "Oyelaran",
    "Penhallow", "Quarrington", "Ravensworth", "Sandoval-Pike", "Thornbury",
    "Underhill", "Vasquell", "Whitlock", "Yarborough", "Zelenko",
    "Abernathy-Cole", "Blackthorn", "Castellane", "Draxler-Moss", "Emberly",
    "Fairweather", "Goldhawk", "Holloway-Brandt", "Istvanffy", "Kovalchuk-Ray",
    "Lockridge", "Montclair", "Nightingale-Ortiz", "Oakenshaw", "Pellegrino-Fox",
    "Quillon", "Rosenquist", "Stormgaard", "Tremaine", "Valdivieso",
    "Westerholt", "Achterberg", "Bramblewood", "Cardenas-Holt", "Delacourt",
]
NICKNAMES = [
    "The Lighthouse", "Copperhead", "Static", "The Ferryman", "Lowtide",
    "Quarry", "The Cartographer", "Bramble", "Hailstorm", "The Locksmith",
    "Paper Tiger", "Undertow", "The Metronome", "Foxglove", "Slate",
    "The Archivist", "Tinderbox", "Northpaw", "Riptide", "The Night Shift",
]
TEAMS = [
    "Iron Harbor MMA", "Northgate Fight Lab", "Saltmarsh Combat Club",
    "Blue Ridge Grappling", "Kiln Street Boxing", "Ember Valley Academy",
    "Riverbend Martial Arts", "Highline Performance Center",
]
STANCES = ["Orthodox"] * 6 + ["Southpaw"] * 3 + ["Switch"]

# name, height range (inches), reach delta range, women's division?
WEIGHT_CLASSES = {
    "Flyweight": (64, 67, False),
    "Bantamweight": (66, 69, False),
    "Featherweight": (67, 71, False),
    "Lightweight": (68, 72, False),
    "Welterweight": (70, 74, False),
    "Middleweight": (72, 76, False),
    "Light Heavyweight": (73, 77, False),
    "Heavyweight": (74, 79, False),
    "Women's Strawweight": (61, 65, True),
    "Women's Flyweight": (63, 67, True),
    "Women's Bantamweight": (65, 69, True),
}
POOL_SIZE = 8  # fighters generated per weight class

CRITICS_SHARP = ["BetDemo: sharpwolf", "BetDemo: kiln_capper", "BetDemo: northpaw_picks"]
CRITICS_STAFF = [
    "Demo Wire: Rowan Vale",
    "Demo Wire: Priya Halloran",
    "Demo Wire: Teodor Brandt",
    "Demo Wire: Marisol Quint",
    "Demo Wire: Callum Oduya",
]
CRITICS_READERS = "Demo Wire Readers"

X_HANDLES = [
    "cagecartographer", "octagon_ledger", "demo_fightfan", "jabstep_jules",
    "roundcard_rita", "southpaw_sam_demo", "tapecheck", "gas_tank_gary",
]
REDDIT_USERS = [
    "u_demo_capper", "grapplefan_404", "leg_kick_larry", "dog_with_a_parlay",
    "the_judges_scorecard", "triangle_choke_tom",
]

# ---------------------------------------------------------------------------
# Event plans. Dates are offsets in days from today (UTC).
#   kind: "upcoming" gets AI picks/bets/critics unless analysed=False;
#         "past" additionally gets winners so accuracy/parlay results populate.
# Card lists run main event first; bout_order is assigned highest-first.
# ---------------------------------------------------------------------------

EVENTS = [
    {
        "name": "Demo Championship 3",
        "offset": 10,
        "venue": "Northbridge Arena",
        "location": "Port Calder, Demo Region",
        "kind": "upcoming",
        "analysed": True,
        "card": [
            ("Lightweight", "Lightweight Title Bout"),
            ("Women's Strawweight", "Women's Strawweight Bout"),
            ("Middleweight", "Middleweight Bout"),
            ("Welterweight", "Welterweight Bout"),
            ("Heavyweight", "Heavyweight Bout"),
            ("Featherweight", "Featherweight Bout"),
            ("Bantamweight", "Bantamweight Bout"),
            ("Light Heavyweight", "Light Heavyweight Bout"),
            ("Women's Bantamweight", "Women's Bantamweight Bout"),
            ("Flyweight", "Flyweight Bout"),
            ("Lightweight", "Lightweight Bout"),
            ("Welterweight", "Welterweight Bout"),
        ],
    },
    {
        "name": "Demo Fight Night 7",
        "offset": 24,
        "venue": "Saltmarsh Pavilion",
        "location": "Kestrel Bay, Demo Region",
        "kind": "upcoming",
        "analysed": True,
        "card": [
            ("Welterweight", "Welterweight Bout"),
            ("Women's Flyweight", "Women's Flyweight Bout"),
            ("Featherweight", "Featherweight Bout"),
            ("Middleweight", "Middleweight Bout"),
            ("Lightweight", "Lightweight Bout"),
            ("Bantamweight", "Bantamweight Bout"),
            ("Heavyweight", "Heavyweight Bout"),
            ("Flyweight", "Flyweight Bout"),
            ("Light Heavyweight", "Light Heavyweight Bout"),
            ("Women's Strawweight", "Women's Strawweight Bout"),
        ],
    },
    {
        # Fights + fighter stats only: exercises the "analysis pending" states.
        "name": "Demo Fight Night 8",
        "offset": 38,
        "venue": "Emberly Events Center",
        "location": "Lowfield, Demo Region",
        "kind": "upcoming",
        "analysed": False,
        "card": [
            ("Middleweight", "Middleweight Bout"),
            ("Featherweight", "Featherweight Bout"),
            ("Lightweight", "Lightweight Bout"),
            ("Women's Bantamweight", "Women's Bantamweight Bout"),
            ("Welterweight", "Welterweight Bout"),
            ("Bantamweight", "Bantamweight Bout"),
            ("Flyweight", "Flyweight Bout"),
            ("Heavyweight", "Heavyweight Bout"),
        ],
    },
    {
        # Within the last 7 days: feeds /api/parlay/results and /api/accuracy.
        "name": "Demo Fight Night 6",
        "offset": -3,
        "venue": "Harborview Coliseum",
        "location": "Port Calder, Demo Region",
        "kind": "past",
        "analysed": True,
        "card": [
            ("Featherweight", "Featherweight Bout"),
            ("Light Heavyweight", "Light Heavyweight Bout"),
            ("Women's Flyweight", "Women's Flyweight Bout"),
            ("Lightweight", "Lightweight Bout"),
            ("Welterweight", "Welterweight Bout"),
            ("Middleweight", "Middleweight Bout"),
            ("Bantamweight", "Bantamweight Bout"),
            ("Heavyweight", "Heavyweight Bout"),
            ("Flyweight", "Flyweight Bout"),
            ("Women's Strawweight", "Women's Strawweight Bout"),
        ],
    },
    {
        "name": "Demo Championship 2",
        "offset": -31,
        "venue": "Northbridge Arena",
        "location": "Port Calder, Demo Region",
        "kind": "past",
        "analysed": True,
        "card": [
            ("Welterweight", "Welterweight Title Bout"),
            ("Bantamweight", "Bantamweight Bout"),
            ("Women's Bantamweight", "Women's Bantamweight Bout"),
            ("Heavyweight", "Heavyweight Bout"),
            ("Lightweight", "Lightweight Bout"),
            ("Middleweight", "Middleweight Bout"),
            ("Featherweight", "Featherweight Bout"),
            ("Light Heavyweight", "Light Heavyweight Bout"),
            ("Flyweight", "Flyweight Bout"),
            ("Women's Flyweight", "Women's Flyweight Bout"),
        ],
    },
]

METHODS = ["KO/TKO", "Submission", "Decision"]

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def connect():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    db = sqlite3.connect(DB_PATH)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    with open(SCHEMA_PATH, "r", encoding="utf-8") as f:
        db.executescript(f.read())
    apply_migrations(db)
    return db


def fmt_height(inches):
    return f"{inches // 12}'{inches % 12}\""


def demo_fighter_names():
    """All fighter names this script can generate (deterministic)."""
    return [f["name"] for f in build_fighter_pool(random.Random(SEED))]


def build_fighter_pool(rng):
    male_names = [(f, s) for f in MALE_FIRST for s in SURNAMES]
    female_names = [(f, s) for f in FEMALE_FIRST for s in SURNAMES]
    rng.shuffle(male_names)
    rng.shuffle(female_names)
    used_first, used_last = set(), set()

    def take(names):
        # Prefer unused first and last names so the roster reads as distinct people.
        for i, (f, s) in enumerate(names):
            if f not in used_first and s not in used_last:
                names.pop(i)
                used_first.add(f)
                used_last.add(s)
                return f"{f} {s}"
        f, s = names.pop(0)
        return f"{f} {s}"

    today = datetime.now(timezone.utc).date()
    pool = []
    for wc, (h_lo, h_hi, female) in WEIGHT_CLASSES.items():
        for _ in range(POOL_SIZE):
            name = take(female_names if female else male_names)
            height = rng.randint(h_lo, h_hi)
            reach = height + rng.randint(-1, 5)
            age_days = rng.randint(24 * 365, 37 * 365)
            pool.append(
                {
                    "name": name,
                    "nickname": rng.choice(NICKNAMES) if rng.random() < 0.55 else None,
                    "record_wins": rng.randint(8, 27),
                    "record_losses": rng.randint(0, 9),
                    "record_draws": 1 if rng.random() < 0.15 else 0,
                    "height": fmt_height(height),
                    "reach": f'{reach}"',
                    "stance": rng.choice(STANCES),
                    "weight_class": wc,
                    "dob": (today - timedelta(days=age_days)).isoformat(),
                    "team": rng.choice(TEAMS),
                    "sig_strikes_per_min": round(rng.uniform(2.1, 7.2), 2),
                    "striking_accuracy": float(rng.randint(38, 63)),
                    "strikes_absorbed_per_min": round(rng.uniform(1.8, 5.9), 2),
                    "takedown_avg": round(rng.uniform(0.0, 4.8), 2),
                    "takedown_accuracy": float(rng.randint(18, 66)),
                    "takedown_defense": float(rng.randint(45, 96)),
                    "submission_avg": round(rng.uniform(0.0, 2.1), 1),
                    # The UI has a "NO PHOTO" fallback, so leave photos empty.
                    "photo_url": None,
                }
            )
    return pool


def fighter_score(f):
    """Crude demo rating so the AI pick and its write-up agree with the stats."""
    striking = f["sig_strikes_per_min"] * f["striking_accuracy"] / 50 - f["strikes_absorbed_per_min"]
    grappling = f["takedown_avg"] * f["takedown_accuracy"] / 50 + f["submission_avg"]
    return striking + grappling + f["takedown_defense"] / 40


def scheduled_rounds(wc_label, bout_order, card_size):
    """5 for a title bout or the main event (top of the card), else 3.

    Same rule as scheduledRoundsSql() in src/lib/parlay.ts and analyze.py.
    """
    return 5 if "title" in wc_label.lower() or bout_order == card_size else 3


def bout_kind(wc_label, bout_order, card_size):
    """'five-round title fight', 'five-round main event' or 'three-round bout'."""
    if "title" in wc_label.lower():
        return "five-round title fight"
    if bout_order == card_size:
        return "five-round main event"
    return "three-round bout"


ROUND_WORDS = {3: "three", 5: "five"}


def ai_reasoning(pick, other, method, conf, rounds=3, kind="three-round bout"):
    pct = round(conf * 100)
    p_first, o_first = pick["name"].split()[0], other["name"].split()[0]
    if pick["sig_strikes_per_min"] >= other["sig_strikes_per_min"]:
        striking = (
            f"{pick['name']} lands {pick['sig_strikes_per_min']} significant strikes per minute "
            f"at {pick['striking_accuracy']:.0f}% accuracy, against {other['name']}'s "
            f"{other['sig_strikes_per_min']} at {other['striking_accuracy']:.0f}%. "
            f"With {o_first} absorbing {other['strikes_absorbed_per_min']} per minute, "
            f"{p_first} should own the volume battle over {ROUND_WORDS.get(rounds, rounds)} rounds."
        )
    else:
        striking = (
            f"{other['name']} is the busier striker on paper ({other['sig_strikes_per_min']} "
            f"significant strikes per minute to {pick['sig_strikes_per_min']}), but {p_first} "
            f"absorbs only {pick['strikes_absorbed_per_min']} per minute and lands at "
            f"{pick['striking_accuracy']:.0f}% accuracy, so the exchanges should stay close."
        )
    if pick["takedown_avg"] >= other["takedown_avg"]:
        grappling = (
            f"The grappling is where this tilts: {p_first} averages {pick['takedown_avg']} "
            f"takedowns per 15 minutes at {pick['takedown_accuracy']:.0f}% accuracy, while "
            f"{o_first} defends {other['takedown_defense']:.0f}% of attempts."
        )
    else:
        grappling = (
            f"{o_first} will look for takedowns ({other['takedown_avg']} per 15 minutes), but "
            f"{p_first} defends {pick['takedown_defense']:.0f}% of attempts and should keep "
            f"this standing for long stretches."
        )
    return (
        f"{striking}\n\n{grappling} Reach is {pick['reach']} versus {other['reach']}.\n\n"
        f"Demo projection for this {kind}: {pick['name']} by {method} at {pct}% confidence. "
        f"This is generated demo text, not a real handicapping model."
    )


def build_bets(rng, pick, other, method, conf):
    last = pick["name"].split()[-1]
    options = [
        ("moneyline", f"{pick['name']} to win",
         f"Volume and accuracy edge ({pick['sig_strikes_per_min']} vs {other['sig_strikes_per_min']} SLpM)."),
        ("method", f"{last} by {method}",
         f"{method} is the most common path given the striking and grappling numbers."),
        ("rounds", rng.choice(["Over 2.5 rounds", "Under 2.5 rounds", "Over 1.5 rounds"]),
         f"Combined finishing rates point this way; {other['name'].split()[0]} absorbs {other['strikes_absorbed_per_min']} per minute."),
        ("rounds", rng.choice(["Fight goes the distance", "Fight does not go the distance"]),
         "Durability and pace on both sides make this a value angle."),
        ("parlay", f"{last} ML + Over 1.5 rounds",
         "Pairs the favourite with a conservative rounds leg for a better price."),
    ]
    count = rng.choice([2, 3, 3])
    chosen = [options[0]] + rng.sample(options[1:], count - 1)
    bets = []
    for bet_type, text, reason in chosen:
        if bet_type == "moneyline":
            c = round(min(0.85, conf), 2)
        else:
            c = round(rng.uniform(0.5, 0.78), 2)
        bets.append((bet_type, text, reason, c))
    return bets


SOCIAL_TEMPLATES = [
    "{a} vs {b} is the fight I'm most excited for on this card. {a_first} has to win the first round.",
    "Tape study on {b}: keeps the right hand low after the jab. {a_first} will find it.",
    "Taking {b} at plus money. Nobody is talking about the takedown defense numbers.",
    "{a} by {method} feels like the most obvious pick on the card. Fading the public?",
    "Weigh-in looked rough for {b_first}. Leaning {a_first} early.",
    "Live dog alert: {b}. Cardio advantage if this goes past the second.",
    "Demo thread: who wins {a} vs {b} and how? Drop your picks below.",
]


# ---------------------------------------------------------------------------
# Delete / seed
# ---------------------------------------------------------------------------


def demo_event_ids(db):
    return [r["id"] for r in db.execute(
        "SELECT id FROM events WHERE name LIKE ?", (DEMO_PREFIX + "%",)
    )]


def demo_fight_ids(db, event_ids):
    if not event_ids:
        return []
    q = ",".join("?" * len(event_ids))
    return [r["id"] for r in db.execute(
        f"SELECT id FROM fights WHERE event_id IN ({q}) ORDER BY id", event_ids
    )]


# Tables whose AUTOINCREMENT counter restarts when --remove leaves them empty.
SEQUENCE_TABLES = (
    "events", "fighters", "fights", "predictions", "recommended_bets", "social_posts",
    "odds_snapshots", "scraper_runs", "bets", "bet_legs",
)


def remove_demo(db):
    event_ids = demo_event_ids(db)
    counts = {}
    # Extras first: odds_snapshots reference the demo fights deleted below.
    fight_ids = demo_fight_ids(db, event_ids)
    for extra in load_extras():
        if hasattr(extra, "remove"):
            counts.update(extra.remove(db, fight_ids))
    if event_ids:
        q = ",".join("?" * len(event_ids))
        fight_sub = f"SELECT id FROM fights WHERE event_id IN ({q})"
        for table in ("social_posts", "recommended_bets", "predictions"):
            cur = db.execute(f"DELETE FROM {table} WHERE fight_id IN ({fight_sub})", event_ids)
            counts[table] = cur.rowcount
        counts["fights"] = db.execute(
            f"DELETE FROM fights WHERE event_id IN ({q})", event_ids
        ).rowcount
        counts["events"] = db.execute(
            f"DELETE FROM events WHERE id IN ({q})", event_ids
        ).rowcount
    names = demo_fighter_names()
    q = ",".join("?" * len(names))
    counts["fighters"] = db.execute(
        f"""DELETE FROM fighters WHERE name IN ({q})
            AND id NOT IN (SELECT fighter_a_id FROM fights)
            AND id NOT IN (SELECT fighter_b_id FROM fights)""",
        names,
    ).rowcount
    # If a table is now empty (demo-only database), restart its AUTOINCREMENT
    # counter so a reseed gets the same ids as a fresh run.
    for table in SEQUENCE_TABLES:
        if db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0:
            db.execute("DELETE FROM sqlite_sequence WHERE name = ?", (table,))
    db.commit()
    return counts


def seed(db):
    rng = random.Random(SEED)
    pool = build_fighter_pool(rng)
    now = datetime.now(timezone.utc).replace(microsecond=0)
    today = now.date()

    # Fighters (upsert by unique name)
    by_class = {}
    for f in pool:
        cols = [k for k in f.keys()]
        row = db.execute("SELECT id FROM fighters WHERE name = ?", (f["name"],)).fetchone()
        if row:
            fid = row["id"]
            sets = ", ".join(f"{c} = ?" for c in cols if c != "name")
            db.execute(
                f"UPDATE fighters SET {sets}, updated_at = datetime('now') WHERE id = ?",
                [f[c] for c in cols if c != "name"] + [fid],
            )
        else:
            fid = db.execute(
                f"INSERT INTO fighters ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
                [f[c] for c in cols],
            ).lastrowid
        f["id"] = fid
        by_class.setdefault(f["weight_class"], []).append(f)

    critics_all = CRITICS_SHARP + CRITICS_STAFF + [CRITICS_READERS]

    for ev in EVENTS:
        date = (today + timedelta(days=ev["offset"])).isoformat()
        event_id = db.execute(
            "INSERT INTO events (name, date, venue, location, card_status) VALUES (?, ?, ?, ?, ?)",
            (ev["name"], date, ev["venue"], ev["location"],
             "completed" if ev["kind"] == "past" else "upcoming"),
        ).lastrowid
        ev["id"] = event_id
        ev["date"] = date
        ev["fights"] = []

        used = set()
        n = len(ev["card"])
        for i, (wc, wc_label) in enumerate(ev["card"]):
            bout_order = n - i
            candidates = [f for f in by_class[wc] if f["id"] not in used]
            a, b = rng.sample(candidates, 2)
            used.update((a["id"], b["id"]))
            card_position = "main" if bout_order > n // 2 else "prelim"
            fight_id = db.execute(
                """INSERT INTO fights (event_id, fighter_a_id, fighter_b_id, weight_class,
                   card_position, bout_order) VALUES (?, ?, ?, ?, ?, ?)""",
                (event_id, a["id"], b["id"], wc_label, card_position, bout_order),
            ).lastrowid
            fight = {"id": fight_id, "a": a, "b": b, "pos": card_position, "order": bout_order}
            ev["fights"].append(fight)

            if not ev["analysed"]:
                continue

            # AI prediction: winner row (with reasoning) and loser row (NULL reasoning),
            # mirroring analyze.py. Loser row is timestamped earlier so the fight API's
            # "ORDER BY created_at DESC" returns the winner row first.
            edge = fighter_score(a) - fighter_score(b) + rng.gauss(0, 0.6)
            pick, other = (a, b) if edge >= 0 else (b, a)
            # Bigger statistical edge, higher confidence (kept in a believable band).
            conf = round(min(0.8, 0.52 + abs(edge) * 0.05 + rng.uniform(0, 0.05)), 2)
            method = rng.choice(METHODS)
            ts_win = (now - timedelta(hours=6)).strftime("%Y-%m-%d %H:%M:%S")
            ts_lose = (now - timedelta(hours=6, seconds=1)).strftime("%Y-%m-%d %H:%M:%S")
            db.execute(
                """INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id,
                   confidence, method_of_victory, reasoning, created_at)
                   VALUES (?, 'ai', 'Claude AI', ?, ?, ?, ?, ?)""",
                (fight_id, pick["id"], conf, method,
                 ai_reasoning(pick, other, method, conf,
                              scheduled_rounds(wc_label, bout_order, n),
                              bout_kind(wc_label, bout_order, n)),
                 ts_win),
            )
            db.execute(
                """INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id,
                   confidence, reasoning, created_at)
                   VALUES (?, 'ai', 'Claude AI', ?, ?, NULL, ?)""",
                (fight_id, other["id"], round(1 - conf, 2), ts_lose),
            )
            fight["ai_pick"] = pick
            fight["method"] = method
            fight["conf"] = conf

            for bet_type, text, reason, c in build_bets(rng, pick, other, method, conf):
                db.execute(
                    """INSERT INTO recommended_bets (fight_id, bet_type, pick, reasoning, confidence)
                       VALUES (?, ?, ?, ?, ?)""",
                    (fight_id, bet_type, text, reason, c),
                )

            # Critic picks: everyone on the main card, sharps only on prelims.
            critics = critics_all if card_position == "main" else CRITICS_SHARP
            if ev["offset"] > 20:  # later event: fewer staff picks in yet
                critics = [c for c in critics if c not in CRITICS_STAFF[3:]]
            for critic in critics:
                chosen = pick if rng.random() < conf + 0.05 else other
                if critic.startswith("BetDemo"):
                    units = rng.choice(["0.5", "1", "1.5", "2", "3"])
                    c = round(rng.uniform(0.35, 0.8), 4)
                    reason = f"Demo handicapper pick ({units}u)"
                elif critic == CRITICS_READERS:
                    c, reason = 0.5, "Demo reader poll majority"
                else:
                    c, reason = 0.5, "Demo staff pick"
                db.execute(
                    """INSERT INTO predictions (fight_id, source_type, source_name,
                       picked_fighter_id, confidence, reasoning) VALUES (?, 'critic', ?, ?, ?, ?)""",
                    (fight_id, critic, chosen["id"], c, reason),
                )

            # Social posts
            n_posts = rng.randint(2, 4) if card_position == "main" else rng.randint(1, 2)
            templates = rng.sample(SOCIAL_TEMPLATES, n_posts)
            x_authors = rng.sample(X_HANDLES, n_posts)
            reddit_authors = rng.sample(REDDIT_USERS, n_posts)
            for k in range(n_posts):
                platform = rng.choice(["x", "x", "reddit"])
                author = x_authors[k] if platform == "x" else reddit_authors[k]
                fa, fb = (a, b) if rng.random() < 0.5 else (b, a)
                content = templates[k].format(
                    a=fa["name"], b=fb["name"], a_first=fa["name"].split()[0],
                    b_first=fb["name"].split()[0], method=method,
                )
                if ev["kind"] == "past":
                    base = datetime.combine(
                        today + timedelta(days=ev["offset"]), datetime.min.time(), timezone.utc
                    )
                    posted = base - timedelta(hours=rng.randint(2, 96))
                else:
                    posted = now - timedelta(hours=rng.randint(0, 140), minutes=rng.randint(0, 59))
                db.execute(
                    """INSERT INTO social_posts (fight_id, platform, author, content, url, posted_at)
                       VALUES (?, ?, ?, ?, ?, ?)""",
                    (fight_id, platform, author, content,
                     f"https://example.com/demo-social/{fight_id}-{k}", posted.isoformat()),
                )

        # Results for past events: AI pick wins about two times in three.
        if ev["kind"] == "past":
            for fight in ev["fights"]:
                pick = fight["ai_pick"]
                other = fight["b"] if pick is fight["a"] else fight["a"]
                winner = pick if rng.random() < 0.67 else other
                db.execute("UPDATE fights SET winner_id = ? WHERE id = ?", (winner["id"], fight["id"]))

    apply_extras(db, pool, now)
    db.commit()
    return pool


def apply_extras(db, pool, now):
    """Run every demo extra with its own RNG; returns {label: count}."""
    counts = {}
    for extra in load_extras():
        ctx = SimpleNamespace(
            seed=SEED, now=now, today=now.date(), events=EVENTS, pool=pool,
            rng=random.Random(SEED + extra.SEED_OFFSET),
        )
        counts.update(extra.apply(db, ctx) or {})
    return counts


def print_summary(db):
    print("\nTable row counts (whole database):")
    for t in ("events", "fighters", "fights", "predictions", "recommended_bets", "social_posts",
              "odds_snapshots", "scraper_runs", "bets", "bet_legs"):
        print(f"  {t:<17} {db.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0]}")
    extras = db.execute(
        """SELECT (SELECT COUNT(*) FROM fights WHERE result_method IS NOT NULL),
                  (SELECT COUNT(*) FROM predictions WHERE odds_decimal IS NOT NULL)"""
    ).fetchone()
    print(f"  {'fight results':<17} {extras[0]}")
    print(f"  {'priced picks':<17} {extras[1]}")

    print("\nDemo events:")
    for ev in db.execute(
        "SELECT id, name, date, card_status FROM events WHERE name LIKE ? ORDER BY date",
        (DEMO_PREFIX + "%",),
    ):
        main = db.execute(
            """SELECT f.id, fa.id AS a_id, fa.name AS a, fb.name AS b FROM fights f
               JOIN fighters fa ON fa.id = f.fighter_a_id
               JOIN fighters fb ON fb.id = f.fighter_b_id
               WHERE f.event_id = ? ORDER BY f.bout_order DESC LIMIT 1""",
            (ev["id"],),
        ).fetchone()
        n = db.execute("SELECT COUNT(*) FROM fights WHERE event_id = ?", (ev["id"],)).fetchone()[0]
        print(f"  [{ev['id']}] {ev['name']} ({ev['date']}, {ev['card_status']}, {n} fights)")
        if main:
            print(f"      main event fight {main['id']}: {main['a']} (fighter {main['a_id']}) vs {main['b']}")
            print(f"      /events/{ev['id']}  /events/{ev['id']}/fights/{main['id']}  /fighters/{main['a_id']}")

    acc = db.execute(
        """SELECT COUNT(*) AS total, SUM(f.winner_id = p.picked_fighter_id) AS correct
           FROM fights f JOIN predictions p ON p.fight_id = f.id
           WHERE f.winner_id IS NOT NULL AND p.source_type = 'ai' AND p.confidence >= 0.5"""
    ).fetchone()
    print(f"\nAI accuracy on resolved fights: {acc['correct'] or 0}/{acc['total']}")


def main():
    parser = argparse.ArgumentParser(description="Seed fictional demo data for offline development.")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--reset", action="store_true", help="delete demo rows, then seed fresh")
    group.add_argument("--remove", action="store_true", help="delete demo rows and exit")
    args = parser.parse_args()

    db = connect()

    if args.reset or args.remove:
        counts = remove_demo(db)
        print("Removed demo rows: " + ", ".join(f"{k}={v}" for k, v in counts.items()))
        if args.remove:
            print_summary(db)
            return 0

    if demo_event_ids(db):
        print("Demo data already present; nothing to do. Use --reset to regenerate it.")
        print_summary(db)
        return 0

    seed(db)
    print(f"Seeded demo data into {DB_PATH}")
    print_summary(db)
    return 0


if __name__ == "__main__":
    sys.exit(main())
