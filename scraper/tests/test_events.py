from datetime import date, datetime, timedelta, timezone

import pytest

import config
import scrape_events as se
from common import get_db
from http_client import FetchError

from conftest import FakeClient, days_from_today

EVENT_URL = "https://www.ufc.com/event/ufc-999"
FN_URL = "https://www.ufc.com/event/ufc-fight-night-test"


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("KhamzatChimaev", "Khamzat Chimaev"),
        ("Khamzat Chimaev", "Khamzat Chimaev"),
        ("  Sean O'Malley ", "Sean O'Malley"),
        ("", ""),
        (None, ""),
    ],
)
def test_fix_name(raw, expected):
    assert se.fix_name(raw) == expected


@pytest.mark.parametrize(
    "value,expected",
    [
        ("1893456000", "2030-01-01"),
        (1893456000, "2030-01-01"),
        ("1893456000.0", "2030-01-01"),
        ("0", ""),
        ("", ""),
        ("not-a-number", ""),
        (None, ""),
        ("99999999999999999999", ""),
    ],
)
def test_parse_timestamp(value, expected):
    assert se.parse_timestamp(value) == expected


def test_parse_event_listing(fixture_text):
    events = se.parse_event_listing(fixture_text("ufc_events_listing.html"))
    assert events == [
        {"name": "UFC 999", "url": EVENT_URL, "date": "2030-01-01",
         "location": "Test Arena Las Vegas, NV"},
        {"name": "UFC Fight Night: Alpha vs Beta", "url": FN_URL, "date": "", "location": ""},
    ]


def test_parse_event_fights(fixture_text):
    fights = se.parse_event_fights(fixture_text("ufc_event_card.html"))
    assert [(f["name_a"], f["name_b"]) for f in fights] == [
        ("Aldric Ashcombe", "Mateusz Rębecki"),
        ("Bastian Brightwater", "Caspian Calloway-Reyes"),
        ("Dorian Dunmore", "Emeric Everhart"),
    ]
    # 4 entries on the page, the malformed one is skipped without using a number
    assert [f["bout_order"] for f in fights] == [4, 3, 2]
    assert [f["card_position"] for f in fights] == ["main", "main", "prelim"]
    assert [f["winner"] for f in fights] == ["a", "b", None]
    assert fights[0]["weight_class"] == "Lightweight Bout"
    assert fights[2]["weight_class"] == ""


def test_parse_handles_empty_and_garbage_html():
    assert se.parse_event_listing("") == []
    assert se.parse_event_fights("<div class='c-listing-fight'></div>") == []


def _fight(a, b, order=3, winner=None, wc="Lightweight", pos="main"):
    return {"name_a": a, "name_b": b, "weight_class": wc, "card_position": pos,
            "bout_order": order, "winner": winner}


def test_upsert_event_idempotent_and_does_not_clobber_with_blanks(db):
    ev = {"name": "UFC 999", "date": "2030-01-01", "location": "Vegas"}
    eid, outcome = se.upsert_event(db, ev)
    assert outcome == "inserted"
    assert se.upsert_event(db, ev) == (eid, "unchanged")
    assert se.upsert_event(db, {**ev, "date": "", "location": ""}) == (eid, "unchanged")
    assert se.upsert_event(db, {**ev, "date": "2030-01-02"}) == (eid, "updated")
    row = db.execute("SELECT date, location FROM events WHERE id = ?", (eid,)).fetchone()
    assert tuple(row) == ("2030-01-02", "Vegas")
    assert db.execute("SELECT COUNT(*) FROM events").fetchone()[0] == 1


def test_upsert_fight_idempotent_corner_swap_and_winner(db):
    eid, _ = se.upsert_event(db, {"name": "E", "date": "2030-01-01", "location": ""})
    assert se.upsert_fight(db, eid, _fight("A One", "B Two")) == "inserted"
    assert se.upsert_fight(db, eid, _fight("A One", "B Two")) == "unchanged"
    # Same pairing listed in the other corner order: no duplicate
    assert se.upsert_fight(db, eid, _fight("B Two", "A One")) == "unchanged"
    # Result posted: winner recorded
    assert se.upsert_fight(db, eid, _fight("A One", "B Two", winner="b")) == "updated"
    # Later scrape without a result never clears the winner
    assert se.upsert_fight(db, eid, _fight("A One", "B Two")) == "unchanged"
    assert db.execute("SELECT COUNT(*) FROM fights").fetchone()[0] == 1
    assert db.execute("SELECT COUNT(*) FROM fighters").fetchone()[0] == 2
    winner = db.execute(
        "SELECT fi.name FROM fights f JOIN fighters fi ON fi.id = f.winner_id"
    ).fetchone()[0]
    assert winner == "B Two"


def _routes(fixture_text, card=None):
    return {
        config.UFC_EVENTS_URL: fixture_text("ufc_events_listing.html"),
        EVENT_URL: card if card is not None else fixture_text("ufc_event_card.html"),
        FN_URL: FetchError(FN_URL, "HTTP 503", status_code=503),
    }


def test_full_run_is_idempotent_and_survives_a_failed_card(db, fixture_text):
    client = FakeClient(_routes(fixture_text))
    stats = se.scrape_upcoming_events(db=db, client=client)
    assert (stats.inserted, stats.failed, stats.fatal) == (2, 0, False)
    assert any("fights summary: inserted=3" in n and "failed=1" in n for n in stats.notes)

    counts = lambda: tuple(  # noqa: E731
        db.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        for t in ("events", "fighters", "fights")
    )
    first = counts()
    assert first == (2, 6, 3)

    stats2 = se.scrape_upcoming_events(db=db, client=FakeClient(_routes(fixture_text)))
    assert counts() == first
    assert stats2.unchanged == 2 and stats2.inserted == 0
    assert stats2.finish(se.log) == 0


def test_one_bad_fight_does_not_abort_the_card(db, fixture_text, monkeypatch):
    real = se.upsert_fight

    def flaky(db_, event_id, fight):
        if fight["name_a"] == "Bastian Brightwater":
            raise RuntimeError("boom")
        return real(db_, event_id, fight)

    monkeypatch.setattr(se, "upsert_fight", flaky)
    se.scrape_upcoming_events(db=db, client=FakeClient(_routes(fixture_text)))
    names = {r[0] for r in db.execute(
        "SELECT fa.name FROM fights f JOIN fighters fa ON fa.id = f.fighter_a_id")}
    assert names == {"Aldric Ashcombe", "Dorian Dunmore"}


def test_listing_failure_is_fatal_and_exits_nonzero(db):
    client = FakeClient({config.UFC_EVENTS_URL: FetchError(config.UFC_EVENTS_URL, "HTTP 503", 503)})
    stats = se.scrape_upcoming_events(db=db, client=client)
    assert stats.fatal
    assert stats.finish(se.log) == 1


def test_every_card_failing_is_a_total_failure(db, fixture_text):
    routes = _routes(fixture_text)
    routes[EVENT_URL] = FetchError(EVENT_URL, "HTTP 500", 500)
    stats = se.scrape_upcoming_events(db=db, client=FakeClient(routes))
    assert stats.finish(se.log) == 1


# --- stale fights and renamed events -------------------------------------------


def _ts(days):
    """Unix timestamp at noon UTC `days` from today (parse_timestamp -> that date)."""
    d = date.today() + timedelta(days=days)
    return int(datetime(d.year, d.month, d.day, 12, tzinfo=timezone.utc).timestamp())


def _listing(*events):
    """events: (name, href, days_from_today)"""
    cards = "".join(
        f"""<article class="c-card-event--result">
              <h3 class="c-card-event--result__headline"><a href="{href}">{name}</a></h3>
              <div data-main-card-timestamp="{_ts(days)}"></div>
              <div class="c-card-event--result__location">Somewhere</div>
            </article>"""
        for name, href, days in events
    )
    return f"<html><body>{cards}</body></html>"


def _card(*pairs):
    """pairs: (name_a, name_b) or (name_a, name_b, winner) in page order."""
    out = []
    for p in pairs:
        a, b, win = (p + (None,))[:3]
        out.append(f"""<div class="c-listing-fight">
          <div class="c-listing-fight__corner-body--blue">
            <div class="c-listing-fight__corner-name">{a}</div>
            {'<div class="c-listing-fight__outcome--win">Win</div>' if win == 'a' else ''}
          </div>
          <div class="c-listing-fight__corner-body--red">
            <div class="c-listing-fight__corner-name">{b}</div>
          </div></div>""")
    return "<html><body>" + "".join(out) + "</body></html>"


def _run(db, listing, cards):
    routes = {config.UFC_EVENTS_URL: listing}
    routes.update(cards)
    return se.scrape_upcoming_events(db=db, client=FakeClient(routes))


def _fights(db, event_id):
    return sorted(
        f"{a} vs {b}" for a, b in db.execute(
            """SELECT fa.name, fb.name FROM fights f
               JOIN fighters fa ON fa.id = f.fighter_a_id
               JOIN fighters fb ON fb.id = f.fighter_b_id
               WHERE f.event_id = ?""", (event_id,))
    )


def _add_dependents(db, fight_id):
    fa = db.execute("SELECT fighter_a_id FROM fights WHERE id = ?", (fight_id,)).fetchone()[0]
    db.execute("INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id) "
               "VALUES (?, 'ai', 'Claude AI', ?)", (fight_id, fa))
    db.execute("INSERT INTO recommended_bets (fight_id, bet_type, pick, reasoning) "
               "VALUES (?, 'moneyline', 'x', 'y')", (fight_id,))
    db.execute("INSERT INTO social_posts (fight_id, platform, author, content, url, posted_at) "
               "VALUES (?, 'reddit', 'a', 'c', 'https://r/x', '2030-01-01')", (fight_id,))


def _fight_id(db, name_a):
    return db.execute(
        "SELECT f.id FROM fights f JOIN fighters fa ON fa.id = f.fighter_a_id WHERE fa.name = ?",
        (name_a,)).fetchone()[0]


URL = "https://www.ufc.com/event/ufc-fight-night-test"


def test_fights_dropped_from_the_card_are_removed_unless_they_have_a_winner(db):
    listing = _listing(("UFC 999", URL, 10))
    _run(db, listing, {URL: _card(("A Alpha", "B Beta"), ("C Gamma", "D Delta"),
                                  ("E Eps", "F Phi"), ("G Gam", "H Eta"))})
    eid = db.execute("SELECT id FROM events").fetchone()[0]
    stale = _fight_id(db, "C Gamma")
    _add_dependents(db, stale)
    # A fight with a recorded result is history and is never removed.
    db.execute("UPDATE fights SET winner_id = fighter_a_id WHERE id = ?", (_fight_id(db, "E Eps"),))

    # C Gamma's opponent is replaced; E Eps vs F Phi disappears from the page.
    stats = _run(db, listing, {URL: _card(("A Alpha", "B Beta"), ("C Gamma", "Z Zeta"),
                                          ("G Gam", "H Eta"))})
    assert stats.finish(se.log) == 0
    assert _fights(db, eid) == ["A Alpha vs B Beta", "C Gamma vs Z Zeta",
                                "E Eps vs F Phi", "G Gam vs H Eta"]
    for table in ("predictions", "recommended_bets", "social_posts"):
        assert db.execute(f"SELECT COUNT(*) FROM {table} WHERE fight_id = ?",
                          (stale,)).fetchone()[0] == 0


def test_no_pruning_when_the_card_is_empty_failed_or_mostly_gone(db):
    listing = _listing(("UFC 999", URL, 10))
    full = _card(("A Alpha", "B Beta"), ("C Gamma", "D Delta"), ("E Eps", "F Phi"))
    _run(db, listing, {URL: full})
    eid = db.execute("SELECT id FROM events").fetchone()[0]
    before = _fights(db, eid)
    _run(db, listing, {URL: "<html><body>maintenance</body></html>"})  # parsed 0 fights
    _run(db, listing, {URL: FetchError(URL, "HTTP 503", 503)})
    # Only one of three fights parsed: more likely a markup problem than a
    # card change, so nothing is deleted.
    _run(db, listing, {URL: _card(("A Alpha", "B Beta"))})
    assert _fights(db, eid) == before


def test_renamed_event_with_the_same_url_is_updated_in_place(db):
    card = _card(("A Alpha", "B Beta"), ("C Gamma", "D Delta"))
    _run(db, _listing(("UFC Fight Night: Alpha vs Beta", URL, 10)), {URL: card})
    eid = db.execute("SELECT id FROM events").fetchone()[0]
    _add_dependents(db, _fight_id(db, "C Gamma"))

    # Beta withdraws: UFC.com renames the event; the URL stays.
    stats = _run(db, _listing(("UFC Fight Night: Alpha vs Zeta", URL, 10)),
                 {URL: _card(("A Alpha", "Z Zeta"), ("C Gamma", "D Delta"))})
    assert stats.finish(se.log) == 0
    rows = db.execute("SELECT id, name, source_url FROM events").fetchall()
    assert [tuple(r) for r in rows] == [(eid, "UFC Fight Night: Alpha vs Zeta", URL)]
    assert _fights(db, eid) == ["A Alpha vs Z Zeta", "C Gamma vs D Delta"]
    # Data attached to unchanged fights survives the rename.
    assert db.execute("SELECT COUNT(*) FROM predictions").fetchone()[0] == 1


def test_renamed_legacy_event_without_url_is_matched_by_date_and_card(db):
    # Row written before source_url existed: same date, shares bouts.
    eid = db.execute("INSERT INTO events (name, date, location) VALUES (?, ?, '')",
                     ("UFC Fight Night: Alpha vs Beta", days_from_today(10))).lastrowid
    for a, b in (("A Alpha", "B Beta"), ("C Gamma", "D Delta")):
        se.upsert_fight(db, eid, {"name_a": a, "name_b": b, "weight_class": "",
                                  "card_position": "main", "bout_order": 1, "winner": None})
    # Unrelated demo-style event on the same date with no shared bouts.
    other = db.execute("INSERT INTO events (name, date, location) VALUES (?, ?, '')",
                       ("Demo Night", days_from_today(10))).lastrowid
    se.upsert_fight(db, other, {"name_a": "Q Demo", "name_b": "R Demo", "weight_class": "",
                                "card_position": "main", "bout_order": 1, "winner": None})

    _run(db, _listing(("UFC Fight Night: Alpha vs Zeta", URL, 10)),
         {URL: _card(("A Alpha", "Z Zeta"), ("C Gamma", "D Delta"))})
    rows = {r[0]: (r[1], r[2]) for r in db.execute("SELECT id, name, source_url FROM events")}
    assert rows == {eid: ("UFC Fight Night: Alpha vs Zeta", URL), other: ("Demo Night", None)}
    assert _fights(db, eid) == ["A Alpha vs Z Zeta", "C Gamma vs D Delta"]


def test_new_event_on_another_date_is_inserted(db):
    _run(db, _listing(("UFC Fight Night: Alpha vs Beta", URL, 10)),
         {URL: _card(("A Alpha", "B Beta"))})
    url2 = "https://www.ufc.com/event/ufc-fight-night-later"
    _run(db, _listing(("UFC Fight Night: Alpha vs Beta", URL, 10),
                      ("UFC Fight Night: Alpha vs Beta 2", url2, 40)),
         {URL: _card(("A Alpha", "B Beta")), url2: _card(("A Alpha", "B Beta"))})
    assert db.execute("SELECT COUNT(*) FROM events").fetchone()[0] == 2


def test_source_url_column_is_added_to_an_old_database(tmp_path):
    import sqlite3

    path = tmp_path / "old.db"
    conn = sqlite3.connect(path)
    with open(config.SCHEMA_PATH, encoding="utf-8") as f:
        conn.executescript(f.read())
    conn.execute("INSERT INTO events (name, date) VALUES ('Old', '2030-01-01')")
    conn.commit()
    conn.close()
    for _ in range(2):  # idempotent
        db = get_db(str(path))
        cols = [r["name"] for r in db.execute("PRAGMA table_info(events)")]
        assert cols.count("source_url") == 1
        assert db.execute("SELECT source_url FROM events").fetchone()[0] is None
        db.close()
