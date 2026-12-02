import json
import os
import re
import subprocess
import sys
from pathlib import Path

import config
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


def _add_post(db, fight_id, url):
    db.execute(
        """INSERT INTO social_posts (fight_id, platform, author, content, url, posted_at)
           VALUES (?, 'reddit', 'old', 'old post', ?, '2029-01-01')""",
        (fight_id, url),
    )


def _posts(db, fight_id):
    return sorted(r[0] for r in db.execute(
        "SELECT url FROM social_posts WHERE fight_id = ?", (fight_id,)))


def test_partial_outage_refreshes_only_fights_whose_searches_all_succeeded(db, fixture_text):
    main, prelim = _seed(db)
    _add_post(db, main, "https://www.reddit.com/old-main")
    _add_post(db, prelim, "https://www.reddit.com/old-prelim")
    listing = fixture_text("reddit_search.json")

    def mma(url, params):
        # Searches about the prelim fight fail; the event-level and main
        # event searches succeed.
        if "Dunmore" in params["q"]:
            raise FetchError(url, "HTTP 503", 503)
        return listing

    client = FakeClient({MMA: mma, BETTING: listing})
    stats = ss.scrape_social_posts(db=db, client=client)
    assert stats.finish(ss.log) == 0
    # The main event was refreshed: old post replaced by the fresh ones.
    new_main = _posts(db, main)
    assert "https://www.reddit.com/old-main" not in new_main and len(new_main) == 3
    # The prelim's search failed, so its existing post is kept untouched.
    assert _posts(db, prelim) == ["https://www.reddit.com/old-prelim"]


def test_rate_limit_after_event_searches_keeps_every_fights_posts(db, fixture_text):
    """Reddit starts answering 429 after the two event-level searches (the
    breaker then opens): the main event's own searches failed too, so no
    fight may lose its posts."""
    main, prelim = _seed(db)
    _add_post(db, main, "https://www.reddit.com/old-main")
    _add_post(db, prelim, "https://www.reddit.com/old-prelim")
    listing = fixture_text("reddit_search.json")
    calls = {"n": 0}

    def flaky(url, params):
        calls["n"] += 1
        if calls["n"] <= 2:
            return listing
        raise FetchError(url, "HTTP 429", 429)

    ss.scrape_social_posts(db=db, client=FakeClient({MMA: flaky, BETTING: flaky}))
    assert _posts(db, main) == ["https://www.reddit.com/old-main"]
    assert _posts(db, prelim) == ["https://www.reddit.com/old-prelim"]


# --- Reddit User-Agent ------------------------------------------------------------

# Reddit's recommended form: <platform>:<app id>:<version> (by /u/<username>)
REDDIT_UA_RE = re.compile(r"^[a-z]+:[A-Za-z0-9._-]+:v\d+(\.\d+)* \(by /u/[A-Za-z0-9_-]+\)$")


def test_default_reddit_user_agent_follows_reddit_format():
    assert REDDIT_UA_RE.match(config.REDDIT_USER_AGENT_DEFAULT)
    # A placeholder, not a real account.
    assert "/u/your_reddit_username" in config.REDDIT_USER_AGENT_DEFAULT


def test_reddit_headers_use_the_configured_user_agent(monkeypatch):
    monkeypatch.setattr(config, "REDDIT_USER_AGENT", "script:test-app:v9 (by /u/someone)")
    assert ss.reddit_headers() == {"User-Agent": "script:test-app:v9 (by /u/someone)",
                                   "Accept": "application/json"}


def test_scraper_builds_its_client_with_the_reddit_headers(db, monkeypatch):
    seen = {}

    class Capture:
        def __init__(self, headers=None, **kwargs):
            seen["headers"] = headers

    monkeypatch.setattr(ss, "HttpClient", Capture)
    monkeypatch.setattr(config, "REDDIT_USER_AGENT", "script:x:v1 (by /u/y)")
    ss.scrape_social_posts(db=db)  # no next event: returns before any request
    assert seen["headers"]["User-Agent"] == "script:x:v1 (by /u/y)"


def _user_agent_with_env(value):
    env = {k: v for k, v in os.environ.items() if k != "REDDIT_USER_AGENT"}
    if value is not None:
        env["REDDIT_USER_AGENT"] = value
    out = subprocess.run(
        [sys.executable, "-c", "import config; print(config.REDDIT_USER_AGENT)"],
        cwd=Path(ss.__file__).resolve().parent, env=env,
        capture_output=True, text=True, check=True,
    )
    return out.stdout.strip()


def test_reddit_user_agent_env_override_and_blank_fallback():
    default = config.REDDIT_USER_AGENT_DEFAULT
    assert _user_agent_with_env(None) == default
    assert _user_agent_with_env("   ") == default
    assert _user_agent_with_env("script:mine:v2 (by /u/me)") == "script:mine:v2 (by /u/me)"
