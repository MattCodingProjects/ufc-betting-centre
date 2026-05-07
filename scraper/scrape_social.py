import sqlite3
import time
from datetime import datetime, timezone
import requests
from config import DB_PATH, SCRAPE_DELAY


def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


HEADERS = {"User-Agent": "UFCBettingCentre/1.0"}

# Keywords that indicate a post is about predictions/analysis, not random mentions
RELEVANCE_KEYWORDS = [
    "prediction", "predict", "pick", "breakdown", "analysis", "preview",
    "betting", "bet", "odds", "parlay", "underdog", "favorite", "favourite",
    "who wins", "who will win", "thoughts on", "how do you see",
    "decision", "knockout", "ko", "tko", "submission", "round",
]


def is_relevant(title, selftext=""):
    """Check if a post is actually about fight prediction/analysis."""
    text = (title + " " + selftext).lower()
    # Must mention at least one relevance keyword
    return any(kw in text for kw in RELEVANCE_KEYWORDS)


def scrape_social_posts():
    """Fetch social media posts related to upcoming fights."""
    db = get_db()

    # Only fetch social posts for the next upcoming event
    fights = db.execute(
        """SELECT f.id, fa.name as fighter_a, fb.name as fighter_b
           FROM fights f
           JOIN fighters fa ON f.fighter_a_id = fa.id
           JOIN fighters fb ON f.fighter_b_id = fb.id
           WHERE f.event_id = (
               SELECT id FROM events WHERE date >= date('now', '-1 day')
               ORDER BY date ASC LIMIT 1
           )"""
    ).fetchall()

    # Also get the event name for broader searches
    event = db.execute(
        """SELECT name FROM events WHERE date >= date('now', '-1 day')
           ORDER BY date ASC LIMIT 1"""
    ).fetchone()
    event_name = event["name"] if event else ""

    print(f"Fetching social posts for {len(fights)} fights...")

    # Clear all old posts for these fights
    for fight in fights:
        db.execute("DELETE FROM social_posts WHERE fight_id = ?", (fight["id"],))
    db.commit()

    # Search for event-level prediction threads first (e.g. "UFC 328 predictions")
    if event_name:
        search_event_predictions(db, fights, event_name)
        time.sleep(SCRAPE_DELAY)

    # Then search per-fight for the main card fights (top 5 by bout order)
    for fight in fights[:5]:
        search_fight_posts(db, fight)
        time.sleep(SCRAPE_DELAY)

    db.commit()
    db.close()
    print("Done fetching social posts.")


def search_event_predictions(db, fights, event_name):
    """Search for event-wide prediction threads and assign to the main event fight."""
    if not fights:
        return

    main_fight_id = fights[0]["id"]

    # Search for prediction threads about the whole event
    queries = [
        f"{event_name} predictions",
        f"{event_name} picks",
    ]

    for query in queries:
        posts = reddit_search("MMA", query, limit=5)
        saved = 0
        for post in posts:
            if is_relevant(post["title"], post.get("selftext", "")):
                save_post(db, main_fight_id, post)
                saved += 1
                if saved >= 3:
                    break
        time.sleep(SCRAPE_DELAY)


def search_fight_posts(db, fight):
    """Search for posts about a specific fight matchup."""
    # Use last names for more precise search
    name_a = fight["fighter_a"].split()[-1]
    name_b = fight["fighter_b"].split()[-1]
    query = f"{name_a} {name_b} prediction OR picks OR breakdown OR odds"

    print(f"  Searching: {fight['fighter_a']} vs {fight['fighter_b']}")

    # Search r/MMA
    posts = reddit_search("MMA", query, limit=8)
    saved = 0
    for post in posts:
        if is_relevant(post["title"], post.get("selftext", "")):
            save_post(db, fight["id"], post)
            saved += 1
            if saved >= 3:
                break

    # Search r/MMAbetting
    time.sleep(SCRAPE_DELAY)
    query_betting = f"{name_a} {name_b}"
    posts = reddit_search("MMAbetting", query_betting, limit=5)
    saved = 0
    for post in posts:
        save_post(db, fight["id"], post)
        saved += 1
        if saved >= 2:
            break


def reddit_search(subreddit, query, limit=10):
    """Search a subreddit and return post data."""
    url = f"https://www.reddit.com/r/{subreddit}/search.json"
    params = {
        "q": query,
        "sort": "relevance",
        "limit": limit,
        "restrict_sr": "on",
        "t": "month",  # Only posts from the last month
    }

    try:
        resp = requests.get(url, headers=HEADERS, params=params, timeout=15)
        resp.raise_for_status()
        data = resp.json()
    except (requests.RequestException, ValueError) as e:
        print(f"  Reddit search failed: {e}")
        return []

    results = []
    for child in data.get("data", {}).get("children", []):
        post = child.get("data", {})
        if post.get("title"):
            results.append(post)
    return results


def save_post(db, fight_id, post):
    """Save a Reddit post to the database."""
    title = post.get("title", "")
    author = post.get("author", "unknown")
    permalink = post.get("permalink", "")
    created = post.get("created_utc", 0)
    selftext = post.get("selftext", "")

    url = f"https://www.reddit.com{permalink}"
    content = title
    if selftext:
        content = f"{title}\n\n{selftext[:300]}"

    posted_at = datetime.fromtimestamp(created, tz=timezone.utc).isoformat()

    # Avoid duplicate URLs
    existing = db.execute(
        "SELECT id FROM social_posts WHERE url = ? AND fight_id = ?", (url, fight_id)
    ).fetchone()
    if existing:
        return

    db.execute(
        """INSERT INTO social_posts (fight_id, platform, author, content, url, posted_at)
           VALUES (?, 'reddit', ?, ?, ?, ?)""",
        (fight_id, author, content, url, posted_at),
    )


if __name__ == "__main__":
    scrape_social_posts()
