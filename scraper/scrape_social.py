"""Fetch Reddit posts about the fights of the next upcoming event.

Writes social_posts. Event-wide prediction threads go to the main event fight;
per-fight searches cover the top five fights by bout order. A fight's posts
are replaced only when every search for that fight succeeded (for the main
event that includes the event-level searches); a fight with a failed search,
or with no search at all, keeps its existing posts, so a full or partial
Reddit outage (e.g. rate limiting part way through) never wipes them.
"""

import logging
import sys
from datetime import datetime, timezone

import config
from common import NEXT_EVENT_SQL, RunStats, atomic, get_db, setup_logging
from http_client import FetchError, HttpClient

log = logging.getLogger("scraper.social")


def reddit_headers():
    """Headers for Reddit. Reddit asks API clients for a unique, descriptive
    User-Agent ('<platform>:<app id>:<version> (by /u/<username>)') rather
    than a browser one; it comes from config.REDDIT_USER_AGENT (env
    REDDIT_USER_AGENT), read at call time."""
    return {"User-Agent": config.REDDIT_USER_AGENT, "Accept": "application/json"}


REDDIT_SEARCH_URL = "https://www.reddit.com/r/{subreddit}/search.json"

# Keywords that indicate a post is about predictions/analysis, not random mentions
RELEVANCE_KEYWORDS = [
    "prediction", "predict", "pick", "breakdown", "analysis", "preview",
    "betting", "bet", "odds", "parlay", "underdog", "favorite", "favourite",
    "who wins", "who will win", "thoughts on", "how do you see",
    "decision", "knockout", "ko", "tko", "submission", "round",
]

MAIN_CARD_SEARCHES = 5


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------


def is_relevant(title, selftext=""):
    """Check if a post is actually about fight prediction/analysis."""
    text = f"{title or ''} {selftext or ''}".lower()
    return any(kw in text for kw in RELEVANCE_KEYWORDS)


def last_name(full_name):
    parts = (full_name or "").split()
    return parts[-1] if parts else ""


def parse_reddit_listing(data):
    """Reddit search JSON -> list of post dicts that have a title."""
    if not isinstance(data, dict):
        return []
    children = (data.get("data") or {}).get("children") or []
    posts = []
    for child in children:
        post = child.get("data") if isinstance(child, dict) else None
        if isinstance(post, dict) and post.get("title"):
            posts.append(post)
    return posts


def post_to_row(post):
    """Reddit post dict -> {author, content, url, posted_at}, or None if unusable."""
    permalink = post.get("permalink") or ""
    if not permalink:
        return None
    title = post.get("title") or ""
    selftext = post.get("selftext") or ""
    content = f"{title}\n\n{selftext[:300]}" if selftext else title
    try:
        created = float(post.get("created_utc") or 0)
        posted_at = datetime.fromtimestamp(created, tz=timezone.utc).isoformat()
    except (TypeError, ValueError, OverflowError, OSError):
        posted_at = datetime.fromtimestamp(0, tz=timezone.utc).isoformat()
    return {
        "author": post.get("author") or "unknown",
        "content": content,
        "url": f"https://www.reddit.com{permalink}",
        "posted_at": posted_at,
    }


def select_posts(posts, limit, require_relevant=True):
    """Pick up to `limit` usable posts, optionally filtered by is_relevant."""
    chosen = []
    for post in posts:
        if require_relevant and not is_relevant(post.get("title"), post.get("selftext")):
            continue
        row = post_to_row(post)
        if row:
            chosen.append(row)
            if len(chosen) >= limit:
                break
    return chosen


# ---------------------------------------------------------------------------
# Network
# ---------------------------------------------------------------------------


class SearchFailed(Exception):
    pass


def reddit_search_params(query, limit=10):
    """Query parameters for one subreddit search.json request."""
    return {
        "q": query,
        "sort": "relevance",
        "limit": limit,
        "restrict_sr": "on",
        "t": "month",  # only posts from the last month
    }


def reddit_search(client, subreddit, query, limit=10):
    """Search a subreddit; returns post dicts, raises SearchFailed on error."""
    params = reddit_search_params(query, limit)
    try:
        data = client.get_json(
            REDDIT_SEARCH_URL.format(subreddit=subreddit), params=params
        )
    except FetchError as e:
        log.warning("Reddit search failed r/%s %r: %s", subreddit, query, e)
        raise SearchFailed(str(e)) from e
    return parse_reddit_listing(data)


# ---------------------------------------------------------------------------
# DB
# ---------------------------------------------------------------------------


def next_event_fights(db):
    return db.execute(
        f"""SELECT f.id, fa.name AS fighter_a, fb.name AS fighter_b
            FROM fights f
            JOIN fighters fa ON f.fighter_a_id = fa.id
            JOIN fighters fb ON f.fighter_b_id = fb.id
            WHERE f.event_id = ({NEXT_EVENT_SQL})
            ORDER BY f.bout_order DESC, f.id ASC"""
    ).fetchall()


def replace_posts(db, fight_ids, posts_by_fight):
    """Replace social posts for the given fights in one transaction.

    Only the fights in fight_ids are touched; posts_by_fight should hold rows
    for those fights only. Returns rows inserted.
    """
    inserted = 0
    with atomic(db):
        for fight_id in fight_ids:
            db.execute("DELETE FROM social_posts WHERE fight_id = ?", (fight_id,))
        for fight_id, rows in posts_by_fight.items():
            seen = set()
            for row in rows:
                if row["url"] in seen:
                    continue
                seen.add(row["url"])
                db.execute(
                    """INSERT INTO social_posts (fight_id, platform, author, content, url, posted_at)
                       VALUES (?, 'reddit', ?, ?, ?, ?)""",
                    (fight_id, row["author"], row["content"], row["url"], row["posted_at"]),
                )
                inserted += 1
    return inserted


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------


def _search(client, stats, subreddit, query, limit):
    """Run one search. Returns (posts, ok)."""
    try:
        posts = reddit_search(client, subreddit, query, limit=limit)
    except SearchFailed:
        stats.record("failed")
        return [], False
    stats.record("unchanged")  # one successful search
    return posts, True


def scrape_social_posts(db=None, client=None):
    stats = RunStats("social")
    searches = RunStats("reddit searches")
    client = client or HttpClient(headers=reddit_headers())
    own_db = db is None
    db = db or get_db()
    try:
        fights = next_event_fights(db)
        event = db.execute(
            f"SELECT name FROM events WHERE id = ({NEXT_EVENT_SQL})"
        ).fetchone()
        event_name = event["name"] if event else ""
        log.info("Fetching social posts for %d fights", len(fights))
        if not fights:
            return stats

        posts_by_fight = {f["id"]: [] for f in fights}
        # fight id -> True while every search made for it succeeded. Fights
        # never searched are absent and keep their posts.
        all_ok = {}

        def searched(fight_id, ok):
            all_ok[fight_id] = all_ok.get(fight_id, True) and ok

        # Event-level prediction threads (e.g. "UFC 328 predictions") -> main event.
        if event_name:
            main_fight_id = fights[0]["id"]
            for query in (f"{event_name} predictions", f"{event_name} picks"):
                posts, ok = _search(client, searches, "MMA", query, limit=5)
                searched(main_fight_id, ok)
                posts_by_fight[main_fight_id] += select_posts(posts, limit=3)

        # Per-fight searches for the top of the card.
        for fight in fights[:MAIN_CARD_SEARCHES]:
            name_a, name_b = last_name(fight["fighter_a"]), last_name(fight["fighter_b"])
            if not name_a or not name_b:
                stats.record("skipped")
                continue
            log.info("Searching: %s vs %s", fight["fighter_a"], fight["fighter_b"])
            query = f"{name_a} {name_b} prediction OR picks OR breakdown OR odds"
            posts, ok = _search(client, searches, "MMA", query, limit=8)
            searched(fight["id"], ok)
            posts_by_fight[fight["id"]] += select_posts(posts, limit=3)

            posts, ok = _search(client, searches, "MMAbetting", f"{name_a} {name_b}", limit=5)
            searched(fight["id"], ok)
            posts_by_fight[fight["id"]] += select_posts(posts, limit=2, require_relevant=False)

        stats.notes.append(searches.summary())
        if searches.succeeded == 0:
            log.error("Every Reddit search failed; keeping existing posts")
            stats.fatal = True
            return stats

        refresh = [fid for fid, ok in all_ok.items() if ok]
        kept = [fid for fid, ok in all_ok.items() if not ok]
        if kept:
            log.warning(
                "A search failed for %d fight(s); keeping their existing posts (fight ids %s)",
                len(kept), kept,
            )
            stats.notes.append(f"kept previous posts for {len(kept)} fight(s) after failed searches")
        try:
            stats.inserted = replace_posts(
                db, refresh, {fid: posts_by_fight[fid] for fid in refresh}
            )
        except Exception:
            log.exception("Failed to save social posts")
            stats.fatal = True
    finally:
        if own_db:
            db.close()
    return stats


def main():
    setup_logging()
    return scrape_social_posts().finish(log)


if __name__ == "__main__":
    sys.exit(main())
