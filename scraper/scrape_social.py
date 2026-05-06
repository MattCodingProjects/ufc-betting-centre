import sqlite3
import time
import requests
from config import DB_PATH, SCRAPE_DELAY, CRITICS


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def scrape_social_posts():
    """Fetch social media posts related to upcoming fights."""
    db = get_db()

    fights = db.execute(
        """SELECT f.id, fa.name as fighter_a, fb.name as fighter_b
           FROM fights f
           JOIN fighters fa ON f.fighter_a_id = fa.id
           JOIN fighters fb ON f.fighter_b_id = fb.id
           JOIN events e ON f.event_id = e.id
           WHERE e.date >= date('now', '-1 day')"""
    ).fetchall()

    print(f"Fetching social posts for {len(fights)} fights...")

    for fight in fights:
        # Clear old posts for this fight
        db.execute("DELETE FROM social_posts WHERE fight_id = ?", (fight["id"],))

        scrape_reddit_posts(db, fight)
        time.sleep(SCRAPE_DELAY)

    db.commit()
    db.close()


def scrape_reddit_posts(db, fight):
    """Search Reddit for discussion about a fight."""
    headers = {
        "User-Agent": "UFCBettingCentre/1.0"
    }

    query = f"{fight['fighter_a']} vs {fight['fighter_b']}"
    # Reddit JSON search endpoint (no auth required)
    url = f"https://www.reddit.com/r/MMA/search.json?q={requests.utils.quote(query)}&sort=new&limit=10&restrict_sr=on"

    print(f"  Reddit search: {query}")

    try:
        resp = requests.get(url, headers=headers, timeout=15)
        resp.raise_for_status()
        data = resp.json()
    except (requests.RequestException, ValueError) as e:
        print(f"  Reddit search failed: {e}")
        return

    posts = data.get("data", {}).get("children", [])

    for post in posts[:5]:
        post_data = post.get("data", {})
        title = post_data.get("title", "")
        author = post_data.get("author", "unknown")
        permalink = post_data.get("permalink", "")
        created = post_data.get("created_utc", 0)

        if not title:
            continue

        url = f"https://www.reddit.com{permalink}"
        content = title
        selftext = post_data.get("selftext", "")
        if selftext:
            content = f"{title}\n\n{selftext[:300]}"

        from datetime import datetime, timezone
        posted_at = datetime.fromtimestamp(created, tz=timezone.utc).isoformat()

        db.execute(
            """INSERT INTO social_posts (fight_id, platform, author, content, url, posted_at)
               VALUES (?, 'reddit', ?, ?, ?, ?)""",
            (fight["id"], author, content, url, posted_at),
        )

    # Also search r/MMAbetting
    time.sleep(SCRAPE_DELAY)
    url_betting = f"https://www.reddit.com/r/MMAbetting/search.json?q={requests.utils.quote(query)}&sort=new&limit=5&restrict_sr=on"

    try:
        resp = requests.get(url_betting, headers=headers, timeout=15)
        resp.raise_for_status()
        data = resp.json()
    except (requests.RequestException, ValueError):
        return

    posts = data.get("data", {}).get("children", [])
    for post in posts[:3]:
        post_data = post.get("data", {})
        title = post_data.get("title", "")
        author = post_data.get("author", "unknown")
        permalink = post_data.get("permalink", "")
        created = post_data.get("created_utc", 0)

        if not title:
            continue

        url = f"https://www.reddit.com{permalink}"

        from datetime import datetime, timezone
        posted_at = datetime.fromtimestamp(created, tz=timezone.utc).isoformat()

        db.execute(
            """INSERT INTO social_posts (fight_id, platform, author, content, url, posted_at)
               VALUES (?, 'reddit', ?, ?, ?, ?)""",
            (fight["id"], author, title, url, posted_at),
        )


def scrape_x_posts(db, fight):
    """
    Placeholder for X/Twitter scraping.
    X's API requires authentication. Options:
    1. Use X API v2 with bearer token (requires developer account)
    2. Use Nitter instances for scraping (availability varies)
    3. Manual curation

    For now, this is a no-op. The user can add their X API credentials
    to .env.local and this function can be expanded.
    """
    print(f"  X scraping not configured (requires API credentials)")
    pass


if __name__ == "__main__":
    scrape_social_posts()
