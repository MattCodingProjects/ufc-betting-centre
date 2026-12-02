from datetime import date, timedelta

import pytest

import scrape_critics as sc
from http_client import FetchError

from conftest import FakeClient, add_event, add_fight


def _fights():
    return [
        {"id": 1, "a_id": 11, "a_name": "Aldric Ashcombe", "b_id": 12,
         "b_name": "Mateusz Rębecki", "bout_order": 3},
        {"id": 2, "a_id": 21, "a_name": "Bastian Brightwater", "b_id": 22,
         "b_name": "Caspian Calloway-Reyes", "bout_order": 2},
        {"id": 3, "a_id": 31, "a_name": "Dorian Dunmore", "b_id": 32,
         "b_name": "Emeric Everhart", "bout_order": 1},
    ]


def test_fold_and_match_fighter():
    fight = _fights()[0]
    assert sc.fold("Rębecki") == "rebecki"
    assert sc.match_fighter("Mateusz Rebecki", fight) == (12, "Mateusz Rębecki")
    assert sc.match_fighter("ASHCOMBE", fight) == (11, "Aldric Ashcombe")
    assert sc.match_fighter("Aldric", fight) == (11, "Aldric Ashcombe")
    assert sc.match_fighter("", fight) == (None, None)
    assert sc.match_fighter("Somebody Else", fight) == (None, None)


def _pair(a_name, b_name):
    return {"id": 1, "a_id": 1, "a_name": a_name, "b_id": 2, "b_name": b_name}


@pytest.mark.parametrize(
    "picked,a_name,b_name",
    [
        # Each of these matched side A through the old substring fallback
        # ('dan' in 'jordan', 'max' in 'maxim', ...).
        ("Dan", "Jordan Leavitt", "Dan Ige"),
        ("Max", "Maxim Grishin", "Thiago Santos"),
        ("Silva", "Silvana Gomez Juarez", "Jessica Penne"),
        ("Al", "Aldric Ashcombe", "Mateusz Rębecki"),
        ("Ian", "Brian Ortega", "Yair Rodriguez"),
        ("Lee", "Kevin Lee Fleet", "Some One"),
    ],
)
def test_match_fighter_needs_whole_tokens(picked, a_name, b_name):
    fight = _pair(a_name, b_name)
    got = sc.match_fighter(picked, fight)
    if picked == "Dan":
        assert got == (2, "Dan Ige")
    elif picked == "Lee":
        assert got == (1, "Kevin Lee Fleet")  # a whole middle token is fine
    else:
        assert got == (None, None)


def test_match_fighter_rules():
    # Surname, accents folded, hyphenated surname parts, apostrophes.
    assert sc.match_fighter("rebecki", _pair("Aldric Ashcombe", "Mateusz Rębecki"))[0] == 2
    assert sc.match_fighter("Reyes", _pair("Caspian Calloway-Reyes", "B B"))[0] == 1
    assert sc.match_fighter("Calloway-Reyes", _pair("Caspian Calloway-Reyes", "B B"))[0] == 1
    assert sc.match_fighter("Sean OMalley", _pair("Sean O'Malley", "Petr Yan"))[0] == 1
    assert sc.match_fighter("O’Malley", _pair("Sean O'Malley", "Petr Yan"))[0] == 1
    # A shared surname is ambiguous on its own; the full pick settles it.
    brothers = _pair("Antonio Silva", "Thiago Alves Silva")
    assert sc.match_fighter("Silva", brothers) == (None, None)
    assert sc.match_fighter("Thiago Silva", brothers) == (2, "Thiago Alves Silva")
    # A pick that fits both sides by first name is rejected.
    assert sc.match_fighter("Jon", _pair("Jon Jones", "Jon Smith")) == (None, None)
    assert sc.match_fighter("...", _pair("Jon Jones", "Jon Smith")) == (None, None)


@pytest.mark.parametrize(
    "picked,a_name",
    [
        # Generational suffixes are ignored on either side.
        ("Rountree Jr.", "Khalil Rountree"),
        ("Khalil Rountree Jr.", "Khalil Rountree"),
        ("Khalil Rountree Jr", "Khalil Rountree"),
        ("Rountree", "Khalil Rountree Jr."),
        ("Khalil Rountree", "Khalil Rountree Jr."),
        ("Jose Aldo Junior", "Jose Aldo"),
        ("Aldo", "Jose Aldo Jr."),
        ("Smith III", "Devonte Smith"),
        # Apostrophe names: spaced, joined and with the apostrophe.
        ("O Malley", "Sean O'Malley"),
        ("Sean O Malley", "Sean O'Malley"),
        ("OMalley", "Sean O'Malley"),
        ("O'Malley", "Sean O Malley"),
        ("OMalley", "Sean O Malley"),
        ("O Malley", "Sean O Malley"),
        # A leading 'Junior' is a first name, not a suffix.
        ("Junior dos Santos", "Junior dos Santos"),
        ("Junior", "Junior dos Santos"),
    ],
)
def test_match_fighter_suffixes_and_apostrophes(picked, a_name):
    assert sc.match_fighter(picked, _pair(a_name, "Merab Dvalishvili")) == (1, a_name)
    assert sc.match_fighter(picked, _pair("Merab Dvalishvili", a_name)) == (2, a_name)


def test_suffixes_do_not_break_fight_pairing():
    fights = [dict(f) for f in _fights()]
    fights[0]["a_name"] = "Aldric Ashcombe Jr."
    assert sc._find_fight_pair(fights, "Rebecki", "Aldric Ashcombe") is fights[0]
    assert sc._find_fight_pair(fights, "Ashcombe Jr", "Mateusz Rebecki") is fights[0]
    assert sc._find_fight_pair(fights, "Calloway-Reyes Junior", "Brightwater") is fights[1]
    events = [{"event_id": 7, "title": "", "main_a": "Aldric Ashcombe",
               "main_b": "Mateusz Rebecki Jr", "date_str": ""}]
    assert sc.betmma_event_id_for(events, fights) == 7


def test_parse_betmma_future_events(fixture_text):
    events = sc.parse_betmma_future_events(fixture_text("betmma_future_events.html"))
    assert events == [
        {"event_id": 4242, "title": "UFC 999: Ashcombe vs Rebecki",
         "main_a": "Aldric Ashcombe", "main_b": "Mateusz Rebecki",
         "date_str": "1st January 2030"},
        {"event_id": 4243, "title": "UFC Fight Night: Somebody vs Else",
         "main_a": "Some Body", "main_b": "Else Where", "date_str": ""},
    ]
    assert sc.betmma_event_id_for(events, _fights()) == 4242
    assert sc.betmma_event_id_for(events, []) is None


def test_parse_betmma_tips(fixture_text):
    rows = sc.parse_betmma_tips(fixture_text("betmma_tips.html"), _fights())
    assert rows == [
        (1, "critic", "BetMMA: SharpShooter", 11, round(1 / 1.80, 4),
         "BetMMA handicapper pick (2u)", 1.80),
        (1, "critic", "BetMMA: DogFinder", 12, 0.4, "BetMMA handicapper pick (1.5u)", 2.50),
    ]


def test_parse_betmma_page_collects_every_priced_handicapper(fixture_text):
    rows, prices = sc.parse_betmma_page(fixture_text("betmma_tips.html"), _fights())
    assert rows == sc.parse_betmma_tips(fixture_text("betmma_tips.html"), _fights())
    # ColdHand (negative ROI) is not a stored pick, but his price is the
    # market's and counts towards the consensus. The fight missing from the
    # DB ("Not InDb") is ignored.
    assert prices == {(1, 11): [1.80, 1.80], (1, 12): [2.50]}


@pytest.mark.parametrize(
    "value,expected",
    [("1.80", 1.80), (2.5, 2.5), ("1.00", None), ("0.5", None), ("1001", 1001.0),
     ("1001.5", None), ("abc", None), (None, None)],
)
def test_valid_decimal_odds(value, expected):
    assert sc.valid_decimal_odds(value) == expected


def test_consensus_price_is_the_median():
    assert sc.consensus_price([1.80, 2.00, 1.90]) == 1.90
    assert sc.consensus_price([1.80, 1.81]) == 1.805
    assert sc.consensus_price([1.80, 0.5]) == 1.80  # unusable price ignored
    assert sc.consensus_price([]) is None


def test_pick_junkie_article_url(fixture_text):
    html = fixture_text("ddg_results.html")
    newest = ("https://mmajunkie.usatoday.com/story/sports/ufc/2029/12/28/"
              "ufc-999-predictions-picks-ashcombe-rebecki")
    oldest = ("https://mmajunkie.usatoday.com/story/sports/ufc/2029/06/01/"
              "ufc-900-predictions-picks-old")
    assert sc.pick_junkie_article_url(html, "2030-01-01") == newest
    # No article in the window: fall back to the first hit
    assert sc.pick_junkie_article_url(html, "2031-06-01") == oldest
    assert sc.pick_junkie_article_url(html, "") == oldest
    assert sc.pick_junkie_article_url("<html></html>", "2030-01-01") is None


def test_parse_mmajunkie_article(fixture_text):
    rows = sc.parse_mmajunkie_article(fixture_text("mmajunkie_article.html"), _fights())
    assert rows == [
        (1, "critic", "MMA Junkie Readers", 11, 0.5, "MMA Junkie staff pick", None),
        (2, "critic", "MMA Junkie Readers", 22, 0.5, "MMA Junkie staff pick", None),
        (1, "critic", "Junkie: Demo Writer", 12, 0.5, "MMA Junkie staff pick", None),
        (2, "critic", "Junkie: Demo Writer", 21, 0.5, "MMA Junkie staff pick", None),
        (3, "critic", "MMA Junkie Staff Consensus", 31, 0.7,
         "MMA Junkie prelim consensus (7-3)", None),
    ]


def test_dedupe_rows():
    r = (1, "critic", "X", 5, 0.5, "a", None)
    other = (1, "critic", "X", 6, 0.5, "a", None)
    assert sc.dedupe_rows([r, r, other]) == [r, other]


def _seed(db):
    eid = add_event(db, "UFC 999", days=4)
    add_fight(db, eid, "Aldric Ashcombe", "Mateusz Rębecki", 3)
    add_fight(db, eid, "Bastian Brightwater", "Caspian Calloway-Reyes", 2)
    add_fight(db, eid, "Dorian Dunmore", "Emeric Everhart", 1)
    return eid


def _routes(fixture_text):
    # The seeded event is 4 days out; date the article 2 days before today
    # so it falls inside the picker's window.
    stamp = (date.today() - timedelta(days=2)).strftime("%Y/%m/%d")
    article = ("https://mmajunkie.usatoday.com/story/sports/ufc/" + stamp +
               "/ufc-999-predictions-picks-ashcombe-rebecki")
    ddg = fixture_text("ddg_results.html").replace("2029/12/28", stamp)
    return {
        sc.BETMMA_FUTURE_URL: fixture_text("betmma_future_events.html"),
        sc.BETMMA_TIPS_URL.format(event_id=4242): fixture_text("betmma_tips.html"),
        sc.DDG_URL: ddg,
        article: fixture_text("mmajunkie_article.html"),
    }


def _count(db):
    return db.execute("SELECT COUNT(*) FROM predictions WHERE source_type='critic'").fetchone()[0]


def test_run_is_idempotent(db, fixture_text):
    _seed(db)
    stats = sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    assert stats.finish(sc.log) == 0
    assert _count(db) == 7
    sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    assert _count(db) == 7


def _by_source(db):
    rows = db.execute(
        "SELECT source_name, COUNT(*) FROM predictions WHERE source_type='critic' "
        "GROUP BY source_name ORDER BY source_name").fetchall()
    return {r[0]: r[1] for r in rows}


def test_one_source_down_refreshes_the_other_and_keeps_its_rows(db, fixture_text):
    _seed(db)
    sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    before = _by_source(db)
    assert any(k.startswith("BetMMA:") for k in before)
    assert any(k.startswith("Junkie:") for k in before)

    # BetMMA answers 503: its existing picks must survive, MMA Junkie is
    # still refreshed.
    routes = _routes(fixture_text)
    routes[sc.BETMMA_TIPS_URL.format(event_id=4242)] = FetchError("u", "HTTP 503", 503)
    stats = sc.scrape_critics(db=db, client=FakeClient(routes))
    assert stats.finish(sc.log) == 0
    assert _by_source(db) == before

    # And the other way round: the Junkie search is blocked.
    routes = _routes(fixture_text)
    routes[sc.DDG_URL] = FetchError(sc.DDG_URL, "HTTP 403", 403)
    assert sc.scrape_critics(db=db, client=FakeClient(routes)).finish(sc.log) == 0
    assert _by_source(db) == before


def test_reached_source_with_no_rows_keeps_existing_rows(db, fixture_text):
    _seed(db)
    sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    before = _by_source(db)
    # BetMMA serves a bot-check page: reached, but nothing parsed.
    routes = _routes(fixture_text)
    routes[sc.BETMMA_TIPS_URL.format(event_id=4242)] = "<html>Just a moment...</html>"
    assert sc.scrape_critics(db=db, client=FakeClient(routes)).finish(sc.log) == 0
    assert _by_source(db) == before


def test_other_critic_sources_are_not_touched(db, fixture_text):
    eid = _seed(db)
    fight = db.execute("SELECT id, fighter_a_id FROM fights WHERE event_id = ? LIMIT 1",
                       (eid,)).fetchone()
    db.execute(
        "INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id) "
        "VALUES (?, 'critic', 'Hand Entered', ?)", (fight[0], fight[1]))
    sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    assert _by_source(db)["Hand Entered"] == 1


def test_total_outage_keeps_existing_picks(db, fixture_text):
    _seed(db)
    sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    down = FetchError("u", "HTTP 503", 503)
    routes = {k: down for k in _routes(fixture_text)}
    stats = sc.scrape_critics(db=db, client=FakeClient(routes))
    assert stats.finish(sc.log) == 1
    assert _count(db) == 7


# --- handicapper prices and consensus odds snapshots ----------------------------

TIPS = sc.BETMMA_TIPS_URL.format(event_id=4242)


def _snapshots(db):
    return [
        tuple(r) for r in db.execute(
            """SELECT fa.name, o.market, o.selection, o.fighter_id = fa.id, o.label,
                      o.odds_decimal, o.source, o.book
                 FROM odds_snapshots o JOIN fighters fa ON fa.id = o.fighter_id
                ORDER BY o.id""")
    ]


def _ml(db, name):
    fid = db.execute("SELECT id FROM fighters WHERE name = ?", (name,)).fetchone()[0]
    return f"ml:{fid}"


def test_handicapper_price_is_stored_on_the_prediction(db, fixture_text):
    _seed(db)
    sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    rows = db.execute(
        "SELECT source_name, odds_decimal FROM predictions WHERE source_type = 'critic' "
        "ORDER BY source_name").fetchall()
    prices = {r[0]: r[1] for r in rows}
    assert prices["BetMMA: SharpShooter"] == 1.80
    assert prices["BetMMA: DogFinder"] == 2.50
    # MMA Junkie quotes no price.
    assert {v for k, v in prices.items() if not k.startswith("BetMMA:")} == {None}


def test_one_consensus_snapshot_per_side_and_no_duplicates(db, fixture_text):
    _seed(db)
    stats = sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    assert stats.finish(sc.log) == 0
    assert "betmma consensus odds: inserted=2 unchanged=0" in stats.notes
    assert _snapshots(db) == [
        ("Aldric Ashcombe", "moneyline", _ml(db, "Aldric Ashcombe"), 1, "Aldric Ashcombe",
         1.80, "betmma", "BetMMA consensus"),
        ("Mateusz Rębecki", "moneyline", _ml(db, "Mateusz Rębecki"), 1, "Mateusz Rębecki",
         2.50, "betmma", "BetMMA consensus"),
    ]
    # Same page again: no new rows.
    stats = sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    assert "betmma consensus odds: inserted=0 unchanged=2" in stats.notes
    assert len(_snapshots(db)) == 2


def test_consensus_snapshot_only_when_the_median_moves_a_cent(db, fixture_text):
    _seed(db)
    sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    tips = fixture_text("betmma_tips.html")

    # One of two 1.80 prices moves to 1.81: median 1.805, under 0.01 -> skipped.
    half = tips.replace("1u @1.80", "1u @1.81")
    routes = {**_routes(fixture_text), TIPS: half}
    sc.scrape_critics(db=db, client=FakeClient(routes))
    assert len(_snapshots(db)) == 2

    # Both move to 1.81: exactly 0.01 -> recorded. The other side is unchanged.
    both = half.replace("2u @1.80", "2u @1.81")
    routes = {**_routes(fixture_text), TIPS: both}
    sc.scrape_critics(db=db, client=FakeClient(routes))
    snaps = _snapshots(db)
    assert [(s[0], s[5]) for s in snaps] == [
        ("Aldric Ashcombe", 1.80), ("Mateusz Rębecki", 2.50), ("Aldric Ashcombe", 1.81)]


def test_consensus_skip_compares_with_betmma_rows_only(db, fixture_text):
    eid = _seed(db)
    sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    fight_id, a_id = db.execute(
        "SELECT id, fighter_a_id FROM fights WHERE event_id = ? ORDER BY bout_order DESC",
        (eid,)).fetchone()
    # A later manual price on the same side does not reset the BetMMA history.
    db.execute(
        "INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label, "
        "odds_decimal, source, book) VALUES (?, 'moneyline', ?, ?, 'x', 3.00, 'manual', 'Book')",
        (fight_id, f"ml:{a_id}", a_id))
    stats = sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    assert "betmma consensus odds: inserted=0 unchanged=2" in stats.notes


def test_snapshots_survive_outages_and_critic_replacement(db, fixture_text):
    _seed(db)
    sc.scrape_critics(db=db, client=FakeClient(_routes(fixture_text)))
    down = FetchError("u", "HTTP 503", 503)
    sc.scrape_critics(db=db, client=FakeClient({k: down for k in _routes(fixture_text)}))
    assert len(_snapshots(db)) == 2
    # Junkie down, BetMMA reached: critic rows replaced, history kept.
    routes = {**_routes(fixture_text), sc.DDG_URL: down}
    sc.scrape_critics(db=db, client=FakeClient(routes))
    assert len(_snapshots(db)) == 2


def test_prices_without_positive_roi_picks_still_snapshot(db, fixture_text):
    _seed(db)
    tips = fixture_text("betmma_tips.html").replace("positive_ROI", "negative_ROI")
    routes = {**_routes(fixture_text), TIPS: tips}
    stats = sc.scrape_critics(db=db, client=FakeClient(routes))
    assert stats.finish(sc.log) == 0
    assert not any(k.startswith("BetMMA:") for k in _by_source(db))
    assert [(s[0], s[5]) for s in _snapshots(db)] == [
        ("Aldric Ashcombe", 1.80), ("Mateusz Rębecki", 2.50)]


def test_junkie_article_url_found_in_ddg_redirect_links():
    """DuckDuckGo HTML wraps results as /l/?uddg=<percent-encoded URL>."""
    from urllib.parse import quote

    target = (
        "https://mmajunkie.usatoday.com/story/sports/ufc/2026/12/10/"
        "ufc-demo-championship-3-predictions-picks-odds"
    )
    html = (
        '<a class="result__a" href="//duckduckgo.com/l/?uddg='
        + quote(target, safe="")
        + '&amp;rut=abc123">UFC picks</a>'
    )
    assert sc.pick_junkie_article_url(html, "2026-12-12") == target


def test_junkie_article_url_dedupes_plain_and_redirect_links():
    target = (
        "https://mmajunkie.usatoday.com/story/sports/ufc/2026/12/10/"
        "ufc-demo-championship-3-predictions-picks"
    )
    from urllib.parse import quote

    html = f'<a href="{target}">x</a><a href="/l/?uddg={quote(target, safe="")}">y</a>'
    assert sc.pick_junkie_article_url(html, "2026-12-12") == target
