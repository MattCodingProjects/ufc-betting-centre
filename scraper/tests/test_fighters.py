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


def _checked(db, name, days_ago, **cols):
    """Mark a fighter as checked `days_ago` days ago, optionally with stats."""
    sets = "".join(f"{k} = ?, " for k in cols)
    db.execute(
        f"""UPDATE fighters SET {sets}
               created_at = datetime('now', '-60 days'),
               updated_at = datetime('now', ?)
           WHERE name = ?""",
        [*cols.values(), f"-{days_ago} days", name],
    )


def test_checked_fighters_without_stats_are_rechecked_after_a_while(db, fixture_text, monkeypatch):
    """A fighter checked under an old slug (e.g. 'jan-bachowicz' before the
    diacritics fix) got a 404, was marked checked with no stats and was never
    fetched again. Checked-but-empty fighters become due again after
    FIGHTER_RECHECK_DAYS; fighters with stats, or checked recently, do not."""
    import config

    monkeypatch.setattr(config, "FIGHTER_RECHECK_DAYS", 7)
    monkeypatch.setattr(config, "FIGHTER_STATS_MAX_AGE_DAYS", 14)
    eid = add_event(db, "UFC 999", days=5)
    add_fight(db, eid, "Jan Błachowicz", "Stats Holder", 2)
    add_fight(db, eid, "Recently Checked", "Record Only", 1)
    _checked(db, "Jan Błachowicz", days_ago=30)
    # Past the recheck delay but within the stats max age: not due.
    _checked(db, "Stats Holder", days_ago=10, reach='76"', record_wins=10)
    _checked(db, "Recently Checked", days_ago=1)
    _checked(db, "Record Only", days_ago=10, record_wins=3, record_losses=1)

    assert [r["name"] for r in sf.fighters_to_update(db)] == ["Jan Błachowicz"]

    client = FakeClient({
        "https://www.ufc.com/athlete/jan-blachowicz": fixture_text("ufc_athlete.html"),
    })
    stats = sf.scrape_fighter_stats(db=db, client=client)
    assert stats.updated == 1
    row = db.execute("SELECT * FROM fighters WHERE name = 'Jan Błachowicz'").fetchone()
    assert row["record_wins"] == 15
    # Idempotent: nothing is due on the next run.
    assert sf.fighters_to_update(db) == []


def test_recheck_of_a_fighter_still_missing_waits_again(db, monkeypatch):
    import config

    monkeypatch.setattr(config, "FIGHTER_RECHECK_DAYS", 7)
    eid = add_event(db, "UFC 999", days=5)
    add_fight(db, eid, "Ghost Fighter", "Other Ghost", 1)
    _checked(db, "Ghost Fighter", days_ago=30)
    _checked(db, "Other Ghost", days_ago=30)
    stats = sf.scrape_fighter_stats(db=db, client=FakeClient({}))  # both 404
    assert stats.skipped == 2
    assert sf.fighters_to_update(db) == []  # marked checked again, waits 7 days


def test_fighters_with_stale_stats_are_refetched(db, fixture_text, monkeypatch):
    import config

    monkeypatch.setattr(config, "FIGHTER_RECHECK_DAYS", 7)
    monkeypatch.setattr(config, "FIGHTER_STATS_MAX_AGE_DAYS", 14)
    eid = add_event(db, "UFC 999", days=5)
    add_fight(db, eid, "Aldric Ashcombe", "Fresh Stats", 1)
    _checked(db, "Aldric Ashcombe", days_ago=20, record_wins=9, reach='70"')
    _checked(db, "Fresh Stats", days_ago=13, record_wins=4)
    # Not on the next event: never fetched, however old.
    later = add_event(db, "UFC 1000", days=40)
    add_fight(db, later, "Old Timer", "Other Old", 1)
    _checked(db, "Old Timer", days_ago=400, record_wins=20)

    assert [r["name"] for r in sf.fighters_to_update(db)] == ["Aldric Ashcombe"]
    client = FakeClient({sf.athlete_url("Aldric Ashcombe"): fixture_text("ufc_athlete.html")})
    stats = sf.scrape_fighter_stats(db=db, client=client)
    assert stats.updated == 1
    row = db.execute("SELECT * FROM fighters WHERE name = 'Aldric Ashcombe'").fetchone()
    assert (row["record_wins"], row["reach"]) == (15, '76"')
    assert sf.fighters_to_update(db) == []


def test_stale_fighter_404_keeps_its_stats_and_waits(db, monkeypatch):
    import config

    monkeypatch.setattr(config, "FIGHTER_STATS_MAX_AGE_DAYS", 14)
    eid = add_event(db, "UFC 999", days=5)
    add_fight(db, eid, "Gone Fighter", "Fresh Stats", 1)
    _checked(db, "Gone Fighter", days_ago=20, record_wins=9, reach='70"')
    _checked(db, "Fresh Stats", days_ago=1, record_wins=4)
    stats = sf.scrape_fighter_stats(db=db, client=FakeClient({}))  # 404
    assert stats.skipped == 1
    row = db.execute("SELECT * FROM fighters WHERE name = 'Gone Fighter'").fetchone()
    assert (row["record_wins"], row["reach"]) == (9, '70"')
    assert sf.fighters_to_update(db) == []


def test_stats_max_age_zero_refetches_every_run(db, monkeypatch):
    import config

    monkeypatch.setattr(config, "FIGHTER_STATS_MAX_AGE_DAYS", 0)
    eid = add_event(db, "UFC 999", days=5)
    add_fight(db, eid, "Has Stats", "No Stats", 1)
    _checked(db, "Has Stats", days_ago=0, record_wins=1)
    _checked(db, "No Stats", days_ago=0)
    assert [r["name"] for r in sf.fighters_to_update(db)] == ["Has Stats"]


def _config_value(name, env):
    """Read a config value in a fresh interpreter with the given environment."""
    import os
    import subprocess
    import sys
    from pathlib import Path

    scraper_dir = Path(sf.__file__).resolve().parent
    full_env = {k: v for k, v in os.environ.items() if k != name}
    full_env.update(env)
    out = subprocess.run(
        [sys.executable, "-c", f"import config; print(config.{name})"],
        cwd=scraper_dir, env=full_env, capture_output=True, text=True, check=True,
    )
    return out.stdout.strip()


def test_stats_max_age_default_and_env_override():
    assert _config_value("FIGHTER_STATS_MAX_AGE_DAYS", {}) == "14"
    assert _config_value("FIGHTER_STATS_MAX_AGE_DAYS", {"FIGHTER_STATS_MAX_AGE_DAYS": "3"}) == "3"
