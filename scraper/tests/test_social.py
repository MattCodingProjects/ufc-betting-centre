import json

import scrape_social as ss
from http_client import FetchError

from conftest import FakeClient, add_event, add_fight

MMA = ss.REDDIT_SEARCH_URL.format(subreddit="MMA")
BETTING = ss.REDDIT_SEARCH_URL.format(subreddit="MMAbetting")


def test_is_relevant():
    assert ss.is_relevant("Main event prediction")
    assert ss.is_relevant("Photo", "thoughts on the KO?")
    assert not ss.is_relevant("Arena photo", "")
    assert not ss.is_relevant(None, None)


def test_last_name():
    assert ss.last_name("Aldric Ashcombe") == "Ashcombe"
    assert ss.last_name("  ") == ""
    assert ss.last_name(None) == ""


def test_parse_listing_and_rows(fixture_text):
    posts = ss.parse_reddit_listing(json.loads(fixture_text("reddit_search.json")))
    assert len(posts) == 4  # the title-less post is dropped
    rows = [ss.post_to_row(p) for p in posts]
    assert rows[0] == {
        "author": "fan_one",
        "content": "Ashcombe vs Rebecki prediction thread\n\nWho wins? I think KO in round 2.",
        "url": "https://www.reddit.com/r/MMA/comments/aaa/thread_one/",
        "posted_at": "2029-12-26T17:20:00+00:00",
    }
    assert rows[2]["posted_at"] == "1970-01-01T00:00:00+00:00"  # bad created_utc
    assert rows[3] is None  # no permalink


def test_parse_listing_rejects_garbage():
    assert ss.parse_reddit_listing(None) == []
    assert ss.parse_reddit_listing({"data": None}) == []
    assert ss.parse_reddit_listing({"data": {"children": ["x", {"data": "y"}]}}) == []


def test_select_posts(fixture_text):
    posts = ss.parse_reddit_listing(json.loads(fixture_text("reddit_search.json")))
    relevant = ss.select_posts(posts, limit=3)
    assert [r["author"] for r in relevant] == ["fan_one", "fan_three"]
    assert len(ss.select_posts(posts, limit=1, require_relevant=False)) == 1


def _seed(db):
    eid = add_event(db, "UFC 999", days=3)
    prelim = add_fight(db, eid, "Dorian Dunmore", "Emeric Everhart", 1)
    main = add_fight(db, eid, "Aldric Ashcombe", "Mateusz Rebecki", 2)
    return main, prelim


def test_run_assigns_posts_and_is_idempotent(db, fixture_text):
    main, prelim = _seed(db)
    listing = fixture_text("reddit_search.json")
    client = lambda: FakeClient({MMA: listing, BETTING: listing})  # noqa: E731

    stats = ss.scrape_social_posts(db=db, client=client())
    assert stats.finish(ss.log) == 0
    per_fight = dict(db.execute(
        "SELECT fight_id, COUNT(*) FROM social_posts GROUP BY fight_id").fetchall())
    # Same three URLs for every search, so duplicates collapse per fight.
    assert per_fight == {main: 3, prelim: 3}

    ss.scrape_social_posts(db=db, client=client())
    assert db.execute("SELECT COUNT(*) FROM social_posts").fetchone()[0] == 6


def test_main_event_is_highest_bout_order(db, fixture_text):
    main, _ = _seed(db)
    fights = ss.next_event_fights(db)
    assert fights[0]["id"] == main


def test_total_outage_keeps_existing_posts_and_fails(db):
    main, _ = _seed(db)
    db.execute(
        """INSERT INTO social_posts (fight_id, platform, author, content, url, posted_at)
           VALUES (?, 'reddit', 'old', 'old post', 'https://www.reddit.com/old', '2029-01-01')""",
        (main,),
    )
    down = FetchError("u", "HTTP 503", 503)
    stats = ss.scrape_social_posts(db=db, client=FakeClient({MMA: down, BETTING: down}))
    assert stats.finish(ss.log) == 1
    assert db.execute("SELECT COUNT(*) FROM social_posts").fetchone()[0] == 1


def test_partial_outage_still_succeeds(db, fixture_text):
    _seed(db)
    down = FetchError("u", "HTTP 503", 503)
    client = FakeClient({MMA: fixture_text("reddit_search.json"), BETTING: down})
    stats = ss.scrape_social_posts(db=db, client=client)
    assert stats.finish(ss.log) == 0
    assert db.execute("SELECT COUNT(*) FROM social_posts").fetchone()[0] > 0
