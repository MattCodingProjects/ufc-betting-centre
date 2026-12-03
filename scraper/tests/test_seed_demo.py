import json
import os
import sqlite3
import subprocess
import sys
from datetime import datetime, timedelta, timezone

import pytest

from conftest import FIXTURES, SCRAPER_DIR

import seed_demo  # noqa: E402
from demo_extras import load_extras  # noqa: E402
from demo_extras.odds import normalize_selection  # noqa: E402

SQLITE_FMT = "%Y-%m-%d %H:%M:%S"

# Pinned core demo data (recorded before the extras existed). The extras use
# their own RNGs, so none of this may change when an extra is added or edited.
# Event 1 fights: (fight_id, fighter_a_id, fighter_b_id, ai_pick_id, ai_confidence)
EVENT1_SNAPSHOT = [
    (1, 29, 27, 29, 0.8), (2, 66, 69, 69, 0.8), (3, 41, 48, 48, 0.69),
    (4, 37, 33, 37, 0.8), (5, 63, 57, 63, 0.8), (6, 23, 17, 23, 0.8),
    (7, 9, 14, 9, 0.58), (8, 54, 50, 54, 0.8), (9, 81, 82, 82, 0.74),
    (10, 6, 2, 6, 0.8), (11, 25, 30, 25, 0.66), (12, 34, 39, 34, 0.8),
]
PAST_WINNERS = {
    31: 17, 32: 52, 33: 76, 34: 26, 35: 36, 36: 47, 37: 12, 38: 63, 39: 1, 40: 71,
    41: 33, 42: 13, 43: 88, 44: 63, 45: 25, 46: 47, 47: 22, 48: 52, 49: 6, 50: 76,
}
EVENTS = {
    1: ("Demo Championship 3", 1, 12), 2: ("Demo Fight Night 7", 13, 22),
    3: ("Demo Fight Night 8", 23, 30), 4: ("Demo Fight Night 6", 31, 40),
    5: ("Demo Championship 2", 41, 50),
}
CORE_COUNTS = {"events": 5, "fighters": 88, "fights": 50, "predictions": 326,
               "recommended_bets": 112, "social_posts": 93}
# Columns that hold wall-clock values; excluded when comparing two seeds.
# Timestamps: SQLite datetime('now') defaults (created_at, updated_at,
# fetched_at, captured_at, finished_at, applied_at) and the ones the seed
# writes relative to now (predictions.created_at, social_posts.posted_at,
# odds_snapshots.captured_at, scraper_runs.started_at/finished_at). Dates the
# seed computes from today (events.date, fighters.dob) change at midnight UTC.
TIME_COLUMNS = {"created_at", "updated_at", "fetched_at", "posted_at", "captured_at",
                "started_at", "finished_at", "applied_at", "last_checked_at",
                "placed_at", "settled_at", "date", "dob"}
# Every table the determinism tests dump.
DUMPED_TABLES = ["events", "fighters", "fights", "predictions", "recommended_bets",
                 "social_posts", "odds_snapshots", "scraper_runs", "bets", "bet_legs"]


def run_seed(db_path, *args):
    env = {**os.environ, "UFC_DB_PATH": str(db_path)}
    proc = subprocess.run(
        [sys.executable, str(SCRAPER_DIR / "seed_demo.py"), *args],
        env=env, capture_output=True, text=True, timeout=120,
    )
    assert proc.returncode == 0, proc.stderr
    return proc.stdout


def parse_ts(text):
    return datetime.strptime(text, SQLITE_FMT).replace(tzinfo=timezone.utc)


# Columns the extras fill in on core rows.
EXTRA_COLUMNS = {"odds_decimal", "result_method", "result_round", "result_time", "result_detail"}


def dump(conn, tables, skip=frozenset()):
    out = {}
    for t in tables:
        cols = [r[1] for r in conn.execute(f"PRAGMA table_info({t})")
                if r[1] not in TIME_COLUMNS and r[1] not in skip]
        out[t] = conn.execute(f"SELECT {', '.join(cols)} FROM {t} ORDER BY id").fetchall()
    return out


@pytest.fixture(scope="module")
def seeded(tmp_path_factory):
    path = tmp_path_factory.mktemp("seed") / "demo.db"
    run_seed(path)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    yield conn
    conn.close()


def test_seed_demo_runs_against_a_temp_db(tmp_path):
    db_path = tmp_path / "demo.db"
    for args in ([], [], ["--reset"]):
        run_seed(db_path, *args)
    conn = sqlite3.connect(db_path)
    counts = {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
              for t in ("events", "fights", "predictions")}
    # Exactly one AI row per analysed fight passes the accuracy route's
    # "confidence >= 0.5" filter (no 0.50/0.50 pairs).
    per_fight = conn.execute(
        """SELECT fight_id, SUM(confidence >= 0.5) FROM predictions
           WHERE source_type = 'ai' GROUP BY fight_id"""
    ).fetchall()
    conn.close()
    assert all(counts.values()), counts
    assert per_fight and all(n == 1 for _, n in per_fight)


# ---------------------------------------------------------------------------
# Core data is pinned
# ---------------------------------------------------------------------------


def test_core_snapshot_is_unchanged(seeded):
    rows = seeded.execute(
        """SELECT f.id, f.fighter_a_id, f.fighter_b_id, p.picked_fighter_id, p.confidence
           FROM fights f JOIN predictions p ON p.fight_id = f.id
           WHERE f.event_id = 1 AND p.source_type = 'ai' AND p.confidence >= 0.5
           ORDER BY f.id"""
    ).fetchall()
    assert [tuple(r) for r in rows] == EVENT1_SNAPSHOT
    winners = dict(seeded.execute(
        "SELECT id, winner_id FROM fights WHERE winner_id IS NOT NULL ORDER BY id"
    ).fetchall())
    assert winners == PAST_WINNERS
    for event_id, (name, lo, hi) in EVENTS.items():
        assert seeded.execute("SELECT name FROM events WHERE id = ?", (event_id,)).fetchone()[0] == name
        ids = [r[0] for r in seeded.execute(
            "SELECT id FROM fights WHERE event_id = ? ORDER BY id", (event_id,))]
        assert ids == list(range(lo, hi + 1))
    for table, n in CORE_COUNTS.items():
        assert seeded.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == n, table
    # Fighter 17: two past and two upcoming bouts (fighter profile fixtures rely on it).
    bouts = seeded.execute(
        """SELECT e.card_status, COUNT(*) FROM fights f JOIN events e ON e.id = f.event_id
           WHERE 17 IN (f.fighter_a_id, f.fighter_b_id) GROUP BY e.card_status"""
    ).fetchall()
    assert dict(bouts) == {"completed": 2, "upcoming": 2}


def test_extras_do_not_change_core_data(tmp_path, monkeypatch):
    def core(path, extras):
        monkeypatch.setattr(seed_demo, "DB_PATH", str(path))
        monkeypatch.setattr(seed_demo, "load_extras", lambda: extras)
        db = seed_demo.connect()
        try:
            seed_demo.seed(db)
            return dump(db, CORE_COUNTS, skip=EXTRA_COLUMNS)
        finally:
            db.close()

    assert core(tmp_path / "with.db", load_extras()) == core(tmp_path / "without.db", [])


def test_time_columns_cover_every_now_default(seeded):
    defaults = {
        (t, r["name"]) for t in DUMPED_TABLES
        for r in seeded.execute(f"PRAGMA table_info({t})")
        if "now" in (r["dflt_value"] or "").lower()
    }
    assert defaults and {c for _, c in defaults} <= TIME_COLUMNS, sorted(defaults)


def test_dump_does_not_depend_on_the_clock(tmp_path, monkeypatch):
    real = datetime

    def seeded_at(path, shift):
        class ShiftedDatetime(real):
            @classmethod
            def now(cls, tz=None):
                return real.now(tz) + shift

        monkeypatch.setattr(seed_demo, "datetime", ShiftedDatetime)
        monkeypatch.setattr(seed_demo, "DB_PATH", str(path))
        db = seed_demo.connect()
        try:
            seed_demo.seed(db)
            return dump(db, DUMPED_TABLES)
        finally:
            db.close()

    # A day, an hour and a second apart: every date and timestamp differs.
    later = timedelta(days=1, hours=1, seconds=1)
    assert seeded_at(tmp_path / "a.db", timedelta(0)) == seeded_at(tmp_path / "b.db", later)


def test_extras_have_unique_seed_offsets():
    names = [m.__name__.rsplit(".", 1)[-1] for m in load_extras()]
    # bets has ORDER 10: it reads the prices and results the others write.
    assert names == ["odds", "results", "scraper_runs", "bets"]
    offsets = [m.SEED_OFFSET for m in load_extras()]
    assert len(set(offsets)) == len(offsets) and 0 not in offsets


# ---------------------------------------------------------------------------
# Migrations and extras
# ---------------------------------------------------------------------------


def test_connect_applies_migrations(seeded):
    applied = {r[0] for r in seeded.execute("SELECT id FROM schema_migrations")}
    on_disk = {n[:-4] for n in os.listdir(SCRAPER_DIR.parent / "database" / "migrations")
               if n.endswith(".sql")}
    assert on_disk <= applied
    cols = {r[1] for r in seeded.execute("PRAGMA table_info(fights)")}
    assert {"result_method", "result_round", "result_time", "result_detail"} <= cols


def test_moneyline_history_for_every_analysed_fight(seeded):
    analysed = [r[0] for r in seeded.execute(
        "SELECT DISTINCT fight_id FROM predictions WHERE source_type = 'ai' ORDER BY fight_id")]
    assert analysed == list(range(1, 23)) + list(range(31, 51))
    assert seeded.execute(
        "SELECT COUNT(*) FROM odds_snapshots WHERE fight_id BETWEEN 23 AND 30").fetchone()[0] == 0
    for fight_id in analysed:
        fight = seeded.execute(
            "SELECT fighter_a_id, fighter_b_id FROM fights WHERE id = ?", (fight_id,)).fetchone()
        rows = seeded.execute(
            """SELECT selection, fighter_id, odds_decimal, captured_at, source, book, label
               FROM odds_snapshots WHERE fight_id = ? AND market = 'moneyline'
                 AND selection LIKE 'ml:%' ORDER BY captured_at, fighter_id""",
            (fight_id,),
        ).fetchall()
        assert len(rows) == 6
        assert {r["fighter_id"] for r in rows} == set(fight)
        assert all(r["selection"] == f"ml:{r['fighter_id']}" for r in rows)
        assert all(r["source"] == "demo" and r["book"] == "DemoBook" for r in rows)
        for i in range(0, 6, 2):
            a, b = rows[i], rows[i + 1]
            assert a["captured_at"] == b["captured_at"]
            book = 1 / a["odds_decimal"] + 1 / b["odds_decimal"]
            assert 1.02 < book < 1.07, (fight_id, book)


def test_odds_timestamps_are_relative_to_now_and_event(seeded):
    now = datetime.now(timezone.utc)
    upcoming = seeded.execute(
        """SELECT o.captured_at FROM odds_snapshots o JOIN fights f ON f.id = o.fight_id
           JOIN events e ON e.id = f.event_id WHERE e.card_status = 'upcoming'"""
    ).fetchall()
    ages = {round((now - parse_ts(r[0])).total_seconds() / 3600) for r in upcoming}
    assert ages == {2, 48, 120}
    for event_id, date in seeded.execute(
        "SELECT id, date FROM events WHERE card_status = 'completed'"
    ):
        start = datetime.fromisoformat(date).replace(tzinfo=timezone.utc) + timedelta(hours=22)
        stamps = {parse_ts(r[0]) for r in seeded.execute(
            """SELECT o.captured_at FROM odds_snapshots o JOIN fights f ON f.id = o.fight_id
               WHERE f.event_id = ?""", (event_id,))}
        assert stamps == {start - timedelta(days=5), start - timedelta(days=2),
                          start - timedelta(hours=2)}


def test_one_price_per_recommended_bet(seeded):
    bets = seeded.execute(
        "SELECT fight_id, bet_type, pick FROM recommended_bets ORDER BY id").fetchall()
    priced = seeded.execute(
        """SELECT fight_id, market, selection, label, odds_decimal FROM odds_snapshots
           WHERE selection LIKE 'bet:%' ORDER BY id"""
    ).fetchall()
    assert len(priced) == len(bets)
    markets = {"moneyline": "moneyline", "method": "method", "rounds": "rounds", "parlay": "other"}
    for bet, row in zip(bets, priced):
        assert row["fight_id"] == bet["fight_id"]
        assert row["market"] == markets[bet["bet_type"]]
        assert row["selection"] == normalize_selection(bet["pick"])
        assert row["label"] == bet["pick"]
        assert 1.0 < row["odds_decimal"] <= 1001


def test_critic_prices(seeded):
    rows = seeded.execute(
        "SELECT source_name, confidence, odds_decimal FROM predictions WHERE source_type = 'critic'"
    ).fetchall()
    for r in rows:
        if r["source_name"].startswith("BetDemo:"):
            assert r["odds_decimal"] == round(1 / r["confidence"], 2)
        else:
            assert r["odds_decimal"] is None
    assert seeded.execute(
        "SELECT COUNT(*) FROM predictions WHERE source_type = 'ai' AND odds_decimal IS NOT NULL"
    ).fetchone()[0] == 0


def test_results_for_past_fights(seeded):
    rows = seeded.execute(
        """SELECT f.id, f.bout_order, f.winner_id, f.result_method, f.result_round,
                  f.result_time, f.result_detail, e.card_status,
                  (SELECT MAX(bout_order) FROM fights g WHERE g.event_id = f.event_id) AS top
           FROM fights f JOIN events e ON e.id = f.event_id"""
    ).fetchall()
    resolved = [r for r in rows if r["card_status"] == "completed"]
    assert len(resolved) == 20
    assert all(r["result_method"] is None for r in rows if r["card_status"] == "upcoming")
    for r in resolved:
        assert r["winner_id"] == PAST_WINNERS[r["id"]]
        assert r["result_method"] in ("KO/TKO", "Submission", "Decision")
        assert r["result_detail"]
        if r["result_method"] == "Decision":
            assert r["result_time"] == "5:00"
            assert r["result_round"] == (5 if r["bout_order"] == r["top"] else 3)
            assert "Decision (" in r["result_detail"]
        else:
            assert 1 <= r["result_round"] <= 3
            m, s = r["result_time"].split(":")
            assert 0 <= int(m) <= 4 and 0 <= int(s) <= 59 and len(s) == 2
    assert len({r["result_method"] for r in resolved}) == 3


def test_scraper_runs(seeded):
    now = datetime.now(timezone.utc)
    rows = seeded.execute("SELECT * FROM scraper_runs ORDER BY id").fetchall()
    assert len(rows) == 10
    assert all(r["origin"] == "demo" for r in rows)
    finished = [r["finished_at"] for r in rows]
    assert finished == sorted(finished)
    latest = {}
    for r in rows:
        assert parse_ts(r["started_at"]) <= parse_ts(r["finished_at"])
        latest[r["scraper"]] = r
    expected = {
        "events": ("success", 2, None), "fighters": ("partial", 26, None),
        "social": ("success", 3, None), "critics": ("failed", 5, "betmma: HTTP 503"),
        "analyze": ("skipped", 2, "ANTHROPIC_API_KEY not set"),
    }
    for scraper, (status, hours, message) in expected.items():
        r = latest[scraper]
        assert r["status"] == status
        age = (now - parse_ts(r["finished_at"])).total_seconds() / 3600
        assert abs(age - hours) < 0.1, (scraper, age)
        if message:
            assert r["message"] == message
        older = [o for o in rows if o["scraper"] == scraper and o["id"] != r["id"]]
        assert len(older) == 1 and older[0]["status"] == "success"
        assert older[0]["finished_at"] < r["finished_at"]


def test_demo_bets(seeded):
    now = datetime.now(timezone.utc)
    bets = seeded.execute("SELECT * FROM bets ORDER BY id").fetchall()
    legs = seeded.execute("SELECT * FROM bet_legs ORDER BY id").fetchall()
    assert len(bets) == 11 and len(legs) == 13
    by_bet = {}
    for leg in legs:
        by_bet.setdefault(leg["bet_id"], []).append(leg)
    assert all(b["book"] == "DemoBook" for b in bets)

    settled = [b for b in bets if b["status"] != "open"]
    opened = [b for b in bets if b["status"] == "open"]
    assert len(settled) == 7 and len(opened) == 4
    assert {b["kind"] for b in settled} == {"single", "parlay"}
    assert {b["kind"] for b in opened} == {"single", "parlay"}
    assert {b["status"] for b in settled} == {"won", "lost"}

    for b in bets:
        bl = by_bet[b["id"]]
        assert (b["kind"] == "parlay") == (len(bl) > 1)
        product = 1.0
        for leg in bl:
            product *= leg["odds_decimal"]
            assert 1.01 <= leg["odds_decimal"] <= 1001
            # Every leg has a price history for CLV.
            assert seeded.execute(
                "SELECT COUNT(*) FROM odds_snapshots WHERE fight_id = ? AND selection = ?",
                (leg["fight_id"], leg["selection"])).fetchone()[0] > 0
        assert b["odds_decimal"] == round(product, 4)
        assert parse_ts(b["placed_at"]) < now

        if b["status"] == "open":
            assert b["settled_at"] is None and b["payout"] is None
            assert all(leg["status"] == "open" for leg in bl)
            continue
        # Settled bets match how GET /api/bets grades moneylines.
        for leg in bl:
            assert leg["selection"].startswith("ml:")
            winner = seeded.execute("SELECT winner_id FROM fights WHERE id = ?",
                                    (leg["fight_id"],)).fetchone()[0]
            assert leg["status"] == ("won" if winner == int(leg["selection"][3:]) else "lost")
        won = all(leg["status"] == "won" for leg in bl)
        assert b["status"] == ("won" if won else "lost")
        assert b["payout"] == (round(b["stake"] * product, 2) if won else 0)
        assert parse_ts(b["placed_at"]) < parse_ts(b["settled_at"]) < now
        event_date = seeded.execute(
            "SELECT e.date FROM fights f JOIN events e ON e.id = f.event_id WHERE f.id = ?",
            (bl[0]["fight_id"],)).fetchone()[0]
        assert b["placed_at"] < f"{event_date} 22:00:00"

    # Open bets sit on upcoming cards; one backs a recommended (non-moneyline) pick.
    open_legs = [leg for b in opened for leg in by_bet[b["id"]]]
    assert any(leg["selection"].startswith("bet:") for leg in open_legs)
    for leg in open_legs:
        assert seeded.execute("SELECT winner_id FROM fights WHERE id = ?",
                              (leg["fight_id"],)).fetchone()[0] is None


# ---------------------------------------------------------------------------
# --remove / --reset
# ---------------------------------------------------------------------------


def test_remove_cleans_extras_and_keeps_other_rows(tmp_path):
    db_path = tmp_path / "demo.db"
    run_seed(db_path)
    conn = sqlite3.connect(db_path)
    # A manual price on a demo fight and a real (non-demo) scraper run.
    conn.execute(
        """INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label,
           odds_decimal, source) VALUES (1, 'moneyline', 'ml:29', 29, 'x', 1.9, 'manual')""")
    conn.execute(
        """INSERT INTO scraper_runs (scraper, origin, status, started_at)
           VALUES ('events', 'script', 'success', datetime('now'))""")
    conn.commit()
    conn.close()

    out = run_seed(db_path, "--remove")
    assert "odds_snapshots=365" in out and "scraper_runs=10" in out and "fight_results=20" in out
    assert "bets=11" in out
    conn = sqlite3.connect(db_path)
    try:
        assert conn.execute("SELECT COUNT(*) FROM odds_snapshots").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM bets").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM bet_legs").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM fights").fetchone()[0] == 0
        assert conn.execute("SELECT origin FROM scraper_runs").fetchall() == [("script",)]
    finally:
        conn.close()


def test_reset_twice_is_identical(tmp_path):
    db_path = tmp_path / "demo.db"
    run_seed(db_path)
    out1 = run_seed(db_path, "--reset")
    conn = sqlite3.connect(db_path)
    tables = DUMPED_TABLES
    dump1 = dump(conn, tables)
    conn.close()
    out2 = run_seed(db_path, "--reset")
    conn = sqlite3.connect(db_path)
    dump2 = dump(conn, tables)
    conn.close()
    assert out1 == out2
    assert dump1 == dump2
    assert "odds_snapshots    364" in out1 and "scraper_runs      10" in out1


# ---------------------------------------------------------------------------
# Selection key normalisation (vectors shared with the TS normalizeSelection)
# ---------------------------------------------------------------------------

VECTORS = json.loads((FIXTURES / "selection_normalization.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("vector", VECTORS, ids=[v["input"] for v in VECTORS])
def test_selection_normalization(vector):
    assert normalize_selection(vector["input"]) == vector["expected"]


def test_selection_vectors_cover_the_rules():
    inputs = [v["input"] for v in VECTORS]
    assert len(VECTORS) >= 20
    assert all(v["expected"].startswith("bet:") for v in VECTORS)
    assert any(any(ord(c) > 127 for c in s) for s in inputs)
    assert any(" " in s for s in inputs)
    assert any(s.rstrip().endswith("!") for s in inputs)
    assert any(s != s.strip() for s in inputs)


# ---------------------------------------------------------------------------
# AI reasoning matches the scheduled length
# ---------------------------------------------------------------------------


def test_ai_reasoning_uses_the_scheduled_rounds(seeded):
    rows = seeded.execute(
        """SELECT f.id, f.weight_class, f.bout_order,
             (SELECT MAX(x.bout_order) FROM fights x WHERE x.event_id = f.event_id) AS top,
             p.reasoning
           FROM fights f JOIN predictions p ON p.fight_id = f.id
           WHERE p.source_type = 'ai' AND p.reasoning IS NOT NULL"""
    ).fetchall()
    assert rows
    five = 0
    for r in rows:
        title = "title" in r["weight_class"].lower()
        main = r["bout_order"] == r["top"]
        text = r["reasoning"]
        if title or main:
            five += 1
            assert "three rounds" not in text and "three-round" not in text, r["id"]
            assert ("five-round title fight" if title else "five-round main event") in text, r["id"]
        else:
            assert "five" not in text and "three-round bout" in text, r["id"]
    assert five >= 3  # title fights and main events of the analysed cards


def test_scheduled_rounds_rule():
    assert seed_demo.scheduled_rounds("Lightweight Title Bout", 3, 12) == 5
    assert seed_demo.scheduled_rounds("Welterweight", 12, 12) == 5
    assert seed_demo.scheduled_rounds("Welterweight", 11, 12) == 3
    text = seed_demo.ai_reasoning(
        {"name": "Ana Bell", "sig_strikes_per_min": 5.0, "striking_accuracy": 50.0,
         "strikes_absorbed_per_min": 3.0, "takedown_avg": 1.0, "takedown_accuracy": 40.0,
         "takedown_defense": 70.0, "reach": 70},
        {"name": "Cy Dunn", "sig_strikes_per_min": 4.0, "striking_accuracy": 45.0,
         "strikes_absorbed_per_min": 4.0, "takedown_avg": 0.5, "takedown_accuracy": 30.0,
         "takedown_defense": 60.0, "reach": 69},
        "Decision", 0.6, 5, "five-round title fight")
    assert "over five rounds" in text and "five-round title fight" in text
