from datetime import date, timedelta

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
        (1, "critic", "BetMMA: SharpShooter", 11, round(1 / 1.80, 4), "BetMMA handicapper pick (2u)"),
        (1, "critic", "BetMMA: DogFinder", 12, 0.4, "BetMMA handicapper pick (1.5u)"),
    ]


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
        (1, "critic", "MMA Junkie Readers", 11, 0.5, "MMA Junkie staff pick"),
        (2, "critic", "MMA Junkie Readers", 22, 0.5, "MMA Junkie staff pick"),
        (1, "critic", "Junkie: Demo Writer", 12, 0.5, "MMA Junkie staff pick"),
        (2, "critic", "Junkie: Demo Writer", 21, 0.5, "MMA Junkie staff pick"),
        (3, "critic", "MMA Junkie Staff Consensus", 31, 0.7, "MMA Junkie prelim consensus (7-3)"),
    ]


def test_dedupe_rows():
    r = (1, "critic", "X", 5, 0.5, "a")
    assert sc.dedupe_rows([r, r, (1, "critic", "X", 6, 0.5, "a")]) == [r, (1, "critic", "X", 6, 0.5, "a")]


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
