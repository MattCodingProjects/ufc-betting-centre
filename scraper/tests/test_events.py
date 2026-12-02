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


def test_fights_dropped_from_the_card_are_removed_unless_they_have_a_result(db):
    listing = _listing(("UFC 999", URL, 10))
    _run(db, listing, {URL: _card(("A Alpha", "B Beta"), ("C Gamma", "D Delta"),
                                  ("E Eps", "F Phi"), ("G Gam", "H Eta"))})
    eid = db.execute("SELECT id FROM events").fetchone()[0]
    stale = _fight_id(db, "C Gamma")
    _add_dependents(db, stale)
    # A fight with a recorded result is history and is never removed; a
    # No Contest (no winner) is a result too.
    db.execute("UPDATE fights SET winner_id = fighter_a_id WHERE id = ?", (_fight_id(db, "E Eps"),))
    db.execute("UPDATE fights SET result_method = 'No Contest' WHERE id = ?",
               (_fight_id(db, "G Gam"),))

    # C Gamma's opponent is replaced; E Eps vs F Phi and G Gam vs H Eta
    # disappear from the page.
    stats = _run(db, listing, {URL: _card(("A Alpha", "B Beta"), ("C Gamma", "Z Zeta"),
                                          ("I Iota", "J Kappa"))})
    assert stats.finish(se.log) == 0
    assert _fights(db, eid) == ["A Alpha vs B Beta", "C Gamma vs Z Zeta",
                                "E Eps vs F Phi", "G Gam vs H Eta", "I Iota vs J Kappa"]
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


# --- fight results ---------------------------------------------------------------


@pytest.mark.parametrize(
    "text,expected",
    [
        ("KO/TKO - Punches", ("KO/TKO", "Punches")),
        ("TKO - Doctor's Stoppage", ("KO/TKO", "Doctor's Stoppage")),
        ("KO", ("KO/TKO", None)),
        ("Submission", ("Submission", None)),
        ("Submission: Armbar", ("Submission", "Armbar")),
        ("Decision - Unanimous", ("Decision", "Unanimous")),
        ("Decision – Split", ("Decision", "Split")),
        ("U-DEC", ("Decision", "Unanimous")),
        ("S-DEC", ("Decision", "Split")),
        ("M-DEC", ("Decision", "Majority")),
        ("DQ", ("DQ", None)),
        ("Disqualification - Illegal Knee", ("DQ", "Illegal Knee")),
        ("Draw", ("Draw", None)),
        # A technical result keeps the word for the bet grader.
        ("Technical Decision - Unanimous", ("Decision", "Technical Unanimous")),
        ("Technical Decision", ("Decision", "Technical")),
        ("Technical Draw", ("Draw", "Technical")),
        ("Technical Draw - Majority", ("Draw", "Technical Majority")),
        ("No Contest - Overturned", ("No Contest", "Overturned")),
        ("Overturned", ("No Contest", None)),
        ("Could Not Continue", (None, "Could Not Continue")),
        ("  ", (None, None)),
        ("", (None, None)),
    ],
)
def test_normalize_method(text, expected):
    assert se.normalize_method(text) == expected


RESULT_KEYS = ("winner", "result_method", "result_round", "result_time", "result_detail")


def test_parse_event_fights_with_results(fixture_text):
    fights = se.parse_event_fights(fixture_text("ufc_event_card_results.html"))
    got = [(f["name_a"], *(f[k] for k in RESULT_KEYS)) for f in fights]
    assert got == [
        ("Aldric Ashcombe", "a", "KO/TKO", 2, "3:41", "Punches"),
        ("Bastian Brightwater", "b", "Decision", 3, "5:00", "Unanimous"),
        ("Dorian Dunmore", "a", "Submission", 1, "4:05", "Rear Naked Choke"),
        ("Fenwick Fairweather", None, "Draw", 3, "5:00", "Decision - Majority"),
        ("Hollis Hartwell", None, "No Contest", 1, "0:32",
         "Could Not Continue - Accidental Eye Poke"),
        ("Jasper Juniper", None, None, None, None, None),
    ]


def test_card_without_result_markup_has_no_result_fields(fixture_text):
    fights = se.parse_event_fights(fixture_text("ufc_event_card.html"))
    assert {tuple(f[k] for k in RESULT_KEYS[1:]) for f in fights} == {(None,) * 4}


def _result_row(db, fight_id):
    return tuple(db.execute(
        "SELECT winner_id, result_method, result_round, result_time, result_detail "
        "FROM fights WHERE id = ?", (fight_id,)).fetchone())


def test_upsert_fight_stores_results_and_never_clears_them(db):
    eid, _ = se.upsert_event(db, {"name": "E", "date": "2030-01-01", "location": ""})
    se.upsert_fight(db, eid, _fight("A One", "B Two"))
    fid = db.execute("SELECT id FROM fights").fetchone()[0]
    a_id = db.execute("SELECT id FROM fighters WHERE name = 'A One'").fetchone()[0]

    result = {"winner": "a", "result_method": "KO/TKO", "result_round": 1,
              "result_time": "2:10", "result_detail": "Punches"}
    assert se.upsert_fight(db, eid, {**_fight("A One", "B Two"), **result}) == "updated"
    assert _result_row(db, fid) == (a_id, "KO/TKO", 1, "2:10", "Punches")
    # A later scrape with blank result slots keeps everything.
    assert se.upsert_fight(db, eid, _fight("A One", "B Two")) == "unchanged"
    blanks = {k: None for k in RESULT_KEYS}
    assert se.upsert_fight(db, eid, {**_fight("A One", "B Two"), **blanks}) == "unchanged"
    assert _result_row(db, fid) == (a_id, "KO/TKO", 1, "2:10", "Punches")
    # A corrected time is taken.
    assert se.upsert_fight(db, eid, {**_fight("A One", "B Two"), **result,
                                     "result_time": "2:11"}) == "updated"
    assert _result_row(db, fid)[3] == "2:11"


def test_new_fight_inserted_with_its_result(db, fixture_text):
    eid, _ = se.upsert_event(db, {"name": "E", "date": "2030-01-01", "location": ""})
    se.save_event_card(db, eid, se.parse_event_fights(
        fixture_text("ufc_event_card_results.html")), se.RunStats("t"))
    rows = db.execute(
        "SELECT fa.name, f.result_method, f.result_round FROM fights f "
        "JOIN fighters fa ON fa.id = f.fighter_a_id ORDER BY f.bout_order DESC").fetchall()
    assert [tuple(r) for r in rows][:2] == [("Aldric Ashcombe", "KO/TKO", 2),
                                           ("Bastian Brightwater", "Decision", 3)]


# --- results pass ------------------------------------------------------------------

RESULTS_CARD_URL = "https://www.ufc.com/event/ufc-past-results"


def _past_event(db, name, days_ago, url, pairs=(("Aldric Ashcombe", "Mateusz Rębecki"),
                                                ("Bastian Brightwater", "Caspian Calloway-Reyes"))):
    eid = db.execute(
        "INSERT INTO events (name, date, location, source_url) VALUES (?, ?, '', ?)",
        (name, days_from_today(-days_ago), url)).lastrowid
    for order, (a, b) in enumerate(pairs, start=1):
        se.upsert_fight(db, eid, {"name_a": a, "name_b": b, "weight_class": "Catchweight",
                                  "card_position": "main", "bout_order": order, "winner": None})
    return eid


def _upcoming_routes(fixture_text):
    return {config.UFC_EVENTS_URL: _listing(("UFC 999", URL, 10)),
            URL: _card(("Q Upcoming", "R Upcoming"))}


def test_results_pass_updates_results_of_a_recent_event_only(db, fixture_text):
    eid = _past_event(db, "UFC Past", 2, RESULTS_CARD_URL)
    before = db.execute("SELECT COUNT(*) FROM fights").fetchone()[0]
    routes = {**_upcoming_routes(fixture_text),
              RESULTS_CARD_URL: fixture_text("ufc_event_card_results.html")}
    stats = se.scrape_upcoming_events(db=db, client=FakeClient(routes))
    assert stats.finish(se.log) == 0
    # Two fights were in the DB and get results; the other four on the page
    # are not inserted.
    assert any(n.startswith("results summary: inserted=0 updated=2 unchanged=0 skipped=4")
               for n in stats.notes)
    assert db.execute("SELECT COUNT(*) FROM fights").fetchone()[0] == before + 1  # + upcoming
    rows = db.execute(
        """SELECT fa.name, w.name, f.result_method, f.result_round, f.result_time,
                  f.result_detail, f.weight_class
             FROM fights f JOIN fighters fa ON fa.id = f.fighter_a_id
             LEFT JOIN fighters w ON w.id = f.winner_id
            WHERE f.event_id = ? ORDER BY f.bout_order""", (eid,)).fetchall()
    assert [tuple(r) for r in rows] == [
        ("Aldric Ashcombe", "Aldric Ashcombe", "KO/TKO", 2, "3:41", "Punches", "Catchweight"),
        ("Bastian Brightwater", "Caspian Calloway-Reyes", "Decision", 3, "5:00", "Unanimous",
         "Catchweight"),
    ]
    # Resolved now: the next run does not fetch it again.
    client = FakeClient(routes)
    se.scrape_upcoming_events(db=db, client=client)
    assert RESULTS_CARD_URL not in [c[0] for c in client.calls]


def test_results_pass_picks_at_most_three_recent_unresolved_events(db):
    def url(n):
        return f"https://www.ufc.com/event/past-{n}"

    for n, days_ago in enumerate((0, 1, 2, 3), start=1):
        _past_event(db, f"Past {n}", days_ago, url(n))
    _past_event(db, "Too Old", 5, url("old"))
    _past_event(db, "Future", -3, url("future"))
    _past_event(db, "No URL", 1, None)
    done = _past_event(db, "Resolved", 1, url("done"))
    db.execute("UPDATE fights SET result_method = 'Decision' WHERE event_id = ?", (done,))
    # A draw or no contest has no winner but is resolved by its method.
    assert [r["name"] for r in se.events_needing_results(db)] == ["Past 1", "Past 2", "Past 3"]
    # Already fetched this run (still on the listing): skipped, the next one moves up.
    assert [r["name"] for r in se.events_needing_results(db, exclude_urls={url(1)})] == [
        "Past 2", "Past 3", "Past 4"]


def test_results_pass_failure_is_not_fatal_and_keeps_data(db, fixture_text):
    eid = _past_event(db, "UFC Past", 1, RESULTS_CARD_URL)
    routes = {**_upcoming_routes(fixture_text),
              RESULTS_CARD_URL: FetchError(RESULTS_CARD_URL, "HTTP 503", 503)}
    stats = se.scrape_upcoming_events(db=db, client=FakeClient(routes))
    assert stats.finish(se.log) == 0
    assert any(n.startswith("results summary:") and "failed=1" in n for n in stats.notes)
    assert db.execute("SELECT COUNT(*) FROM fights WHERE event_id = ?", (eid,)).fetchone()[0] == 2


def test_results_pass_does_not_refetch_an_event_still_on_the_listing(db, fixture_text):
    # The upcoming run already fetched URL; an unresolved event with that URL
    # dated today must not be fetched a second time.
    db.execute("INSERT INTO events (name, date, location, source_url) VALUES (?, ?, '', ?)",
               ("UFC 999", days_from_today(0), URL))
    client = FakeClient({config.UFC_EVENTS_URL: _listing(("UFC 999", URL, 0)),
                         URL: _card(("A Alpha", "B Beta"))})
    se.scrape_upcoming_events(db=db, client=client)
    assert [c[0] for c in client.calls].count(URL) == 1


def test_pruned_fights_take_their_odds_snapshots_with_them(db):
    listing = _listing(("UFC 999", URL, 10))
    _run(db, listing, {URL: _card(("A Alpha", "B Beta"), ("C Gamma", "D Delta"),
                                  ("E Eps", "F Phi"))})
    stale, kept = _fight_id(db, "C Gamma"), _fight_id(db, "A Alpha")
    for fid in (stale, kept):
        fa = db.execute("SELECT fighter_a_id FROM fights WHERE id = ?", (fid,)).fetchone()[0]
        db.execute(
            "INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label, "
            "odds_decimal, source, book) VALUES (?, 'moneyline', ?, ?, 'x', 1.9, 'betmma', 'B')",
            (fid, f"ml:{fa}", fa))
    _add_dependents(db, stale)
    db.execute("PRAGMA foreign_keys = ON")
    _run(db, listing, {URL: _card(("A Alpha", "B Beta"), ("E Eps", "F Phi"))})
    assert db.execute("SELECT COUNT(*) FROM fights WHERE id = ?", (stale,)).fetchone()[0] == 0
    assert [r[0] for r in db.execute("SELECT fight_id FROM odds_snapshots")] == [kept]


def test_a_stale_fight_with_manual_odds_is_never_pruned(db, caplog):
    listing = _listing(("UFC 999", URL, 10))
    _run(db, listing, {URL: _card(("A Alpha", "B Beta"), ("C Gamma", "D Delta"),
                                  ("E Eps", "F Phi"), ("G Gam", "H Eta"))})
    eid = db.execute("SELECT id FROM events").fetchone()[0]
    manual, pruned = _fight_id(db, "C Gamma"), _fight_id(db, "E Eps")
    for fid, source in ((manual, "manual"), (manual, "betmma"), (pruned, "betmma")):
        fa = db.execute("SELECT fighter_a_id FROM fights WHERE id = ?", (fid,)).fetchone()[0]
        db.execute(
            "INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label, "
            "odds_decimal, source) VALUES (?, 'moneyline', ?, ?, 'x', 1.9, ?)",
            (fid, f"ml:{fa}", fa, source))
    _add_dependents(db, pruned)

    # Both C Gamma vs D Delta and E Eps vs F Phi drop off the card (for
    # instance UFC.com corrects a name). The user's manual odds must survive.
    with caplog.at_level("INFO", logger="scraper.events"):
        _run(db, listing, {URL: _card(("A Alpha", "B Beta"), ("G Gam", "H Eta"))})
    assert _fights(db, eid) == ["A Alpha vs B Beta", "C Gamma vs D Delta", "G Gam vs H Eta"]
    assert db.execute("SELECT COUNT(*) FROM odds_snapshots WHERE fight_id = ?",
                      (manual,)).fetchone()[0] == 2
    assert db.execute("SELECT COUNT(*) FROM odds_snapshots WHERE fight_id = ?",
                      (pruned,)).fetchone()[0] == 0
    text = caplog.text
    assert "C Gamma vs D Delta" in text and "1 manual odds row(s)" in text
    assert ("predictions=1, recommended_bets=1, social_posts=1, odds_snapshots=1"
            in text)


def test_a_stale_fight_with_bet_legs_is_never_pruned(db, caplog):
    """Bets in the ledger keep their fight: bet_legs is not a FIGHT_DEPENDENT."""
    assert "bet_legs" not in se.FIGHT_DEPENDENTS
    listing = _listing(("UFC 999", URL, 10))
    _run(db, listing, {URL: _card(("A Alpha", "B Beta"), ("C Gamma", "D Delta"),
                                  ("E Eps", "F Phi"), ("G Gam", "H Eta"))})
    eid = db.execute("SELECT id FROM events").fetchone()[0]
    bet_on, pruned = _fight_id(db, "C Gamma"), _fight_id(db, "E Eps")
    fa = db.execute("SELECT fighter_a_id FROM fights WHERE id = ?", (bet_on,)).fetchone()[0]
    bet_id = db.execute(
        "INSERT INTO bets (kind, stake, odds_decimal) VALUES ('single', 10, 2.1)").lastrowid
    db.execute(
        "INSERT INTO bet_legs (bet_id, fight_id, market, selection, label, odds_decimal) "
        "VALUES (?, ?, 'moneyline', ?, 'C Gamma', 2.1)", (bet_id, bet_on, f"ml:{fa}"))
    _add_dependents(db, pruned)
    db.execute("PRAGMA foreign_keys = ON")

    with caplog.at_level("INFO", logger="scraper.events"):
        _run(db, listing, {URL: _card(("A Alpha", "B Beta"), ("G Gam", "H Eta"))})
    assert _fights(db, eid) == ["A Alpha vs B Beta", "C Gamma vs D Delta", "G Gam vs H Eta"]
    assert [tuple(r) for r in db.execute("SELECT fight_id, status FROM bet_legs")] == [(bet_on, "open")]
    assert db.execute("SELECT status FROM bets").fetchone()[0] == "open"
    assert "1 bet leg(s) in the ledger" in caplog.text
    assert f"fight {bet_on} is no longer on the card" in caplog.text


@pytest.mark.parametrize("method", ["No Contest", "Draw"])
def test_a_no_contest_or_draw_clears_the_old_winner(db, method):
    eid, _ = se.upsert_event(db, {"name": "E", "date": "2030-01-01", "location": ""})
    won = {**_fight("A One", "B Two"), "winner": "a", "result_method": "KO/TKO",
           "result_round": 1, "result_time": "1:00", "result_detail": "Punches"}
    se.upsert_fight(db, eid, won)
    fid = db.execute("SELECT id FROM fights").fetchone()[0]
    overturned = {**won, "winner": None, "result_method": method, "result_round": None,
                  "result_time": None, "result_detail": "Overturned"}

    assert se.update_fight_result(db, eid, overturned) == "updated"
    assert _result_row(db, fid) == (None, method, 1, "1:00", "Overturned")
    assert se.update_fight_result(db, eid, overturned) == "unchanged"

    # The same through the full card upsert, from a fresh win.
    se.upsert_fight(db, eid, won)
    assert _result_row(db, fid)[0] is not None
    assert se.upsert_fight(db, eid, overturned) == "updated"
    assert _result_row(db, fid)[:2] == (None, method)
    # A scrape that lacks a result still never clears anything.
    assert se.update_fight_result(db, eid, _fight("A One", "B Two")) == "unchanged"
    assert _result_row(db, fid)[:2] == (None, method)


def test_a_new_fight_with_a_no_contest_has_no_winner(db):
    eid, _ = se.upsert_event(db, {"name": "E", "date": "2030-01-01", "location": ""})
    se.upsert_fight(db, eid, {**_fight("A One", "B Two"), "winner": "a",
                              "result_method": "No Contest"})
    assert _result_row(db, db.execute("SELECT id FROM fights").fetchone()[0])[:2] == (
        None, "No Contest")
