import pytest

import scrape_fighters as sf
from http_client import FetchError

from conftest import FakeClient, add_event, add_fight


@pytest.mark.parametrize(
    "name,slug",
    [
        ("Mateusz Rębecki", "mateusz-rebecki"),
        ("José Aldo", "jose-aldo"),
        ("Jiří Procházka", "jiri-prochazka"),
        ("Jan Błachowicz", "jan-blachowicz"),
        ("Da'Mon Blackshear", "damon-blackshear"),
        ("  Sean  O'Malley ", "sean-omalley"),
        ("Zhang Weili", "zhang-weili"),
        ("", ""),
    ],
)
def test_name_to_slug(name, slug):
    assert sf.name_to_slug(name) == slug


@pytest.mark.parametrize(
    "value,expected",
    [("74.00", "6'2\""), ("70.5", "5'10\""), ("6' 2\"", "6' 2\""), ("", "")],
)
def test_format_height(value, expected):
    assert sf.format_height(value) == expected


def test_format_reach():
    assert sf.format_reach("76.50") == '76"'
    assert sf.format_reach("n/a") == "n/a"


def test_parse_fighter_page(fixture_text):
    assert sf.parse_fighter_page(fixture_text("ufc_athlete.html")) == {
        "photo_url": "https://example.test/headshot.png",
        "record_wins": 15,
        "record_losses": 2,
        "record_draws": 1,
        "height": "6'2\"",
        "reach": '76"',
        "stance": "Muay Thai",
        "sig_strikes_per_min": 5.12,
        "strikes_absorbed_per_min": 3.40,
        "takedown_avg": 1.75,
        "submission_avg": 0.6,
        "takedown_defense": 80.0,
        "striking_accuracy": 52.0,
        "takedown_accuracy": 41.0,
    }


def test_parse_fighter_page_empty():
    assert sf.parse_fighter_page("<html></html>") == {}


def test_apply_updates_ignores_unknown_columns(db):
    db.execute("INSERT INTO fighters (name) VALUES ('X')")
    sf.apply_fighter_updates(db, 1, {"reach": '70"', "name = 'hacked', reach": "x"})
    row = db.execute("SELECT name, reach FROM fighters").fetchone()
    assert tuple(row) == ("X", '70"')


def test_run_updates_marks_404_and_leaves_network_errors(db, fixture_text):
    eid = add_event(db, "UFC 999", days=5)
    add_fight(db, eid, "Aldric Ashcombe", "Mateusz Rębecki", 2)
    add_fight(db, eid, "Ghost Fighter", "Flaky Fighter", 1)
    # created_at == updated_at for all of them, so all four are due
    client = FakeClient({
        sf.athlete_url("Aldric Ashcombe"): fixture_text("ufc_athlete.html"),
        "https://www.ufc.com/athlete/mateusz-rebecki": "<html>nothing useful</html>",
        sf.athlete_url("Flaky Fighter"): FetchError("u", "HTTP 503", 503),
        # Ghost Fighter has no route -> FakeClient answers 404
    })
    stats = sf.scrape_fighter_stats(db=db, client=client)
    assert (stats.updated, stats.skipped, stats.failed) == (1, 2, 1)
    assert stats.finish(sf.log) == 0

    row = db.execute("SELECT * FROM fighters WHERE name = 'Aldric Ashcombe'").fetchone()
    assert row["record_wins"] == 15 and row["height"] == "6'2\""

    # Fighters that were updated or checked are not fetched again; the
    # network failure is retried on the next run.
    remaining = [r["name"] for r in sf.fighters_to_update(db)]
    assert remaining == ["Flaky Fighter"]


def test_all_failures_exit_nonzero(db):
    eid = add_event(db, "UFC 999", days=5)
    add_fight(db, eid, "A A", "B B", 1)
    boom = FetchError("u", "HTTP 500", 500)
    client = FakeClient({sf.athlete_url("A A"): boom, sf.athlete_url("B B"): boom})
    assert sf.scrape_fighter_stats(db=db, client=client).finish(sf.log) == 1
