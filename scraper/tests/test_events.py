import pytest

import config
import scrape_events as se
from http_client import FetchError

from conftest import FakeClient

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
