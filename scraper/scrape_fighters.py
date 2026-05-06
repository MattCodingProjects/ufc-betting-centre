import sqlite3
import time
import requests
from bs4 import BeautifulSoup
from config import DB_PATH, SCRAPE_DELAY, SHERDOG_BASE_URL


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def scrape_fighter_stats():
    """Scrape detailed stats for all fighters in the database."""
    db = get_db()
    fighters = db.execute("SELECT id, name FROM fighters").fetchall()
    print(f"Updating stats for {len(fighters)} fighters...")

    for fighter in fighters:
        time.sleep(SCRAPE_DELAY)
        update_fighter_from_sherdog(db, fighter["id"], fighter["name"])

    db.close()


def update_fighter_from_sherdog(db, fighter_id, name):
    """Search Sherdog for a fighter and update their stats."""
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
    }

    # Search for fighter
    search_url = f"{SHERDOG_BASE_URL}/stats/fightfinder?SearchTxt={requests.utils.quote(name)}"
    print(f"  Looking up {name}...")

    try:
        resp = requests.get(search_url, headers=headers, timeout=15)
        resp.raise_for_status()
    except requests.RequestException as e:
        print(f"  Failed to search for {name}: {e}")
        return

    soup = BeautifulSoup(resp.text, "html.parser")

    # Find first result link
    result_link = soup.select_one('a[href*="/fighter/"]')
    if not result_link:
        print(f"  No Sherdog profile found for {name}")
        return

    profile_url = result_link.get("href", "")
    if not profile_url.startswith("http"):
        profile_url = f"{SHERDOG_BASE_URL}{profile_url}"

    time.sleep(SCRAPE_DELAY)

    # Fetch fighter profile
    try:
        resp = requests.get(profile_url, headers=headers, timeout=15)
        resp.raise_for_status()
    except requests.RequestException as e:
        print(f"  Failed to fetch profile for {name}: {e}")
        return

    soup = BeautifulSoup(resp.text, "html.parser")

    # Extract data — selectors are best-effort, Sherdog layout changes
    updates = {}

    # Record
    record_el = soup.select_one(".record, .bio_graph .counter")
    if record_el:
        text = record_el.get_text(strip=True)
        parts = text.replace(" ", "").split("-")
        if len(parts) >= 2:
            try:
                updates["record_wins"] = int(parts[0])
                updates["record_losses"] = int(parts[1])
                updates["record_draws"] = int(parts[2]) if len(parts) > 2 else 0
            except ValueError:
                pass

    # Nickname
    nick_el = soup.select_one(".nickname, .bio_graph .nickname")
    if nick_el:
        updates["nickname"] = nick_el.get_text(strip=True).strip('"')

    # Height
    height_el = soup.select_one('[itemprop="height"], .item.height .new_value')
    if height_el:
        updates["height"] = height_el.get_text(strip=True)

    # Weight class
    wc_el = soup.select_one('[itemprop="weight"], .item.wclass .new_value')
    if wc_el:
        updates["weight_class"] = wc_el.get_text(strip=True)

    # Photo
    photo_el = soup.select_one(".profile_image img, .bio_graph img")
    if photo_el and photo_el.get("src"):
        updates["photo_url"] = photo_el["src"]

    if updates:
        set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
        values = list(updates.values()) + [fighter_id]
        db.execute(
            f"UPDATE fighters SET {set_clause}, updated_at = datetime('now') WHERE id = ?",
            values,
        )
        db.commit()
        print(f"  Updated {name}: {list(updates.keys())}")
    else:
        print(f"  No data extracted for {name}")


if __name__ == "__main__":
    scrape_fighter_stats()
