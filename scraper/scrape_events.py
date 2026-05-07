import sqlite3
import os
import re
import time
from datetime import datetime, timezone
import requests
from bs4 import BeautifulSoup
from config import DB_PATH, SCRAPE_DELAY


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    schema_path = os.path.join(os.path.dirname(__file__), "..", "database", "schema.sql")
    with open(schema_path) as f:
        conn.executescript(f.read())
    return conn


HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
}


def scrape_upcoming_events():
    """Scrape upcoming UFC events from UFC.com."""
    print("Scraping UFC events...")
    try:
        resp = requests.get("https://www.ufc.com/events", headers=HEADERS, timeout=15)
        resp.raise_for_status()
    except requests.RequestException as e:
        print(f"Failed to fetch events page: {e}")
        return

    soup = BeautifulSoup(resp.text, "html.parser")
    cards = soup.select(".c-card-event--result")
    print(f"Found {len(cards)} events on listing page")

    db = get_db()

    for card in cards:
        headline = card.select_one(".c-card-event--result__headline a")
        if not headline:
            continue

        name = headline.get_text(strip=True)
        href = headline.get("href", "")
        url = href if href.startswith("http") else f"https://www.ufc.com{href}"

        # Date from timestamp
        ts_el = card.select_one("[data-main-card-timestamp]")
        date_str = ""
        if ts_el:
            ts = int(ts_el.get("data-main-card-timestamp", "0"))
            if ts:
                date_str = datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")

        # Location
        location_el = card.select_one(".c-card-event--result__location")
        location = location_el.get_text(strip=True) if location_el else ""

        # Upsert event
        existing = db.execute("SELECT id FROM events WHERE name = ?", (name,)).fetchone()
        if existing:
            db.execute(
                "UPDATE events SET date = ?, location = ?, updated_at = datetime('now') WHERE id = ?",
                (date_str, location, existing["id"]),
            )
            event_id = existing["id"]
        else:
            cursor = db.execute(
                "INSERT INTO events (name, date, venue, location) VALUES (?, ?, ?, ?)",
                (name, date_str, "", location),
            )
            event_id = cursor.lastrowid

        db.commit()

        time.sleep(SCRAPE_DELAY)
        scrape_event_fights(db, event_id, url)

    db.close()
    print("Done scraping events.")


def scrape_event_fights(db, event_id, url):
    """Scrape fights from an event detail page."""
    print(f"  Scraping fights: {url}")
    try:
        resp = requests.get(url, headers=HEADERS, timeout=15)
        resp.raise_for_status()
    except requests.RequestException as e:
        print(f"  Failed: {e}")
        return

    soup = BeautifulSoup(resp.text, "html.parser")
    fight_els = soup.select(".c-listing-fight")
    print(f"  Found {len(fight_els)} fights")

    bout_order = len(fight_els)
    for fight_el in fight_els:
        names = fight_el.select(".c-listing-fight__corner-name")
        if len(names) < 2:
            continue

        name_a = fix_name(names[0].get_text(strip=True))
        name_b = fix_name(names[1].get_text(strip=True))

        if not name_a or not name_b:
            continue

        wc_el = fight_el.select_one(".c-listing-fight__class-text")
        weight_class = wc_el.get_text(strip=True) if wc_el else ""

        card_position = "main" if bout_order > len(fight_els) // 2 else "prelim"

        fighter_a_id = upsert_fighter(db, name_a)
        fighter_b_id = upsert_fighter(db, name_b)

        # Check for winner (past events have win/loss indicators)
        # Blue corner = fighter A (first name), Red corner = fighter B
        winner_id = None
        blue_body = fight_el.select_one(".c-listing-fight__corner-body--blue")
        red_body = fight_el.select_one(".c-listing-fight__corner-body--red")
        if blue_body and blue_body.select_one(".c-listing-fight__outcome--win"):
            winner_id = fighter_a_id
        elif red_body and red_body.select_one(".c-listing-fight__outcome--win"):
            winner_id = fighter_b_id

        existing = db.execute(
            "SELECT id FROM fights WHERE event_id = ? AND fighter_a_id = ? AND fighter_b_id = ?",
            (event_id, fighter_a_id, fighter_b_id),
        ).fetchone()

        if existing:
            if winner_id:
                db.execute(
                    "UPDATE fights SET winner_id = ? WHERE id = ?",
                    (winner_id, existing["id"]),
                )
        else:
            db.execute(
                "INSERT INTO fights (event_id, fighter_a_id, fighter_b_id, weight_class, card_position, bout_order, winner_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (event_id, fighter_a_id, fighter_b_id, weight_class, card_position, bout_order, winner_id),
            )

        bout_order -= 1

    db.commit()


def fix_name(raw):
    """Add spaces before uppercase letters in concatenated names like 'KhamzatChimaev' -> 'Khamzat Chimaev'."""
    # Insert space before uppercase letters that follow lowercase letters
    spaced = re.sub(r"([a-z])([A-Z])", r"\1 \2", raw)
    return spaced.strip()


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
