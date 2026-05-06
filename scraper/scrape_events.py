import sqlite3
import time
import requests
from bs4 import BeautifulSoup
from config import DB_PATH, SCRAPE_DELAY, UFC_EVENTS_URL


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def scrape_upcoming_events():
    """Scrape upcoming UFC events from UFC.com."""
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
    }

    print("Scraping UFC events...")
    try:
        resp = requests.get(UFC_EVENTS_URL, headers=headers, timeout=15)
        resp.raise_for_status()
    except requests.RequestException as e:
        print(f"Failed to fetch events page: {e}")
        return []

    soup = BeautifulSoup(resp.text, "html.parser")
    events = []

    # UFC.com event cards — structure may change, so we try multiple selectors
    event_items = soup.select(".c-card-event--result__headline, .c-card-event--result")
    if not event_items:
        event_items = soup.select("[data-main-card-timestamp]")

    # Fallback: look for event links
    if not event_items:
        event_links = soup.select('a[href*="/event/"]')
        for link in event_links[:10]:
            title = link.get_text(strip=True)
            href = link.get("href", "")
            if title and "/event/" in href:
                events.append({
                    "name": title,
                    "date": "",
                    "venue": "",
                    "location": "",
                    "url": href if href.startswith("http") else f"https://www.ufc.com{href}",
                })

    print(f"Found {len(events)} events")

    # For each event, try to scrape the detail page for fight card
    db = get_db()
    for event_data in events:
        if not event_data.get("url"):
            continue

        time.sleep(SCRAPE_DELAY)
        scrape_event_detail(db, event_data)

    db.close()
    return events


def scrape_event_detail(db, event_data):
    """Scrape an individual event page for fights."""
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
    }

    url = event_data["url"]
    print(f"  Scraping event detail: {url}")

    try:
        resp = requests.get(url, headers=headers, timeout=15)
        resp.raise_for_status()
    except requests.RequestException as e:
        print(f"  Failed to fetch event detail: {e}")
        return

    soup = BeautifulSoup(resp.text, "html.parser")

    # Extract event info
    name = event_data.get("name", "Unknown Event")
    date = ""
    venue = ""
    location = ""

    # Try to find date
    date_el = soup.select_one("[data-main-card-timestamp]")
    if date_el:
        date = date_el.get("data-main-card-timestamp", "")

    # Try to find venue/location
    venue_el = soup.select_one(".field--name-venue")
    if venue_el:
        venue = venue_el.get_text(strip=True)

    location_el = soup.select_one(".field--name-location")
    if location_el:
        location = location_el.get_text(strip=True)

    # Upsert event
    cursor = db.execute(
        """INSERT INTO events (name, date, venue, location)
           VALUES (?, ?, ?, ?)
           ON CONFLICT DO NOTHING""",
        (name, date, venue, location),
    )

    if cursor.lastrowid:
        event_id = cursor.lastrowid
    else:
        row = db.execute("SELECT id FROM events WHERE name = ?", (name,)).fetchone()
        event_id = row["id"] if row else None

    if not event_id:
        return

    # Extract fights from the card
    fight_cards = soup.select(".c-listing-fight")
    bout_order = len(fight_cards)

    for fight_el in fight_cards:
        fighters = fight_el.select(".c-listing-fight__corner-name")
        if len(fighters) < 2:
            continue

        name_a = fighters[0].get_text(strip=True)
        name_b = fighters[1].get_text(strip=True)

        if not name_a or not name_b:
            continue

        # Determine card position
        card_position = "main"
        parent = fight_el.find_parent(class_="fight-card-prelims")
        if parent:
            card_position = "prelim"

        # Upsert fighters
        fighter_a_id = upsert_fighter(db, name_a)
        fighter_b_id = upsert_fighter(db, name_b)

        # Weight class
        weight_el = fight_el.select_one(".c-listing-fight__class-text")
        weight_class = weight_el.get_text(strip=True) if weight_el else ""

        # Insert fight
        db.execute(
            """INSERT OR IGNORE INTO fights (event_id, fighter_a_id, fighter_b_id, weight_class, card_position, bout_order)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (event_id, fighter_a_id, fighter_b_id, weight_class, card_position, bout_order),
        )
        bout_order -= 1

    db.commit()


def upsert_fighter(db, name):
    """Insert fighter if not exists, return id."""
    row = db.execute("SELECT id FROM fighters WHERE name = ?", (name,)).fetchone()
    if row:
        return row["id"]
    cursor = db.execute("INSERT INTO fighters (name) VALUES (?)", (name,))
    db.commit()
    return cursor.lastrowid


if __name__ == "__main__":
    scrape_upcoming_events()
