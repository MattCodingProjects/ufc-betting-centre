"""Scrape upcoming UFC events and their fight cards from UFC.com.

Writes: events (name, date, location), fighters (name only; stats come from
scrape_fighters.py) and fights (pairing, weight class, card position, bout
order, winner once the result is posted).
"""

import logging
import re
import sys
from datetime import datetime, timezone
from urllib.parse import urljoin

from bs4 import BeautifulSoup

import config
from common import RunStats, atomic, get_db, setup_logging
from http_client import FetchError, HttpClient

log = logging.getLogger("scraper.events")


# ---------------------------------------------------------------------------
# Pure parsing helpers (html -> dicts)
# ---------------------------------------------------------------------------


def fix_name(raw):
    """Add spaces before uppercase letters in concatenated names like
    'KhamzatChimaev' -> 'Khamzat Chimaev', and collapse whitespace."""
    spaced = re.sub(r"([a-z])([A-Z])", r"\1 \2", raw or "")
    return spaced.strip()


def parse_timestamp(value):
    """Unix timestamp (string or int) -> 'YYYY-MM-DD' in UTC, or '' if unusable."""
    try:
        ts = int(float(str(value).strip()))
    except (TypeError, ValueError):
        return ""
    if ts <= 0:
        return ""
    try:
        return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
    except (OverflowError, OSError, ValueError):
        return ""


def parse_event_listing(html, base_url=config.UFC_BASE_URL):
    """Parse the UFC.com /events listing into event dicts.

    Returns [{name, url, date, location}]. Cards without a headline link are
    skipped.
    """
    soup = BeautifulSoup(html, "html.parser")
    events = []
    for card in soup.select(".c-card-event--result"):
        headline = card.select_one(".c-card-event--result__headline a")
        if not headline:
            continue
        # get_text(strip=True) without a separator, exactly as before: the
        # event name is the upsert key, so its extraction must stay stable.
        name = headline.get_text(strip=True)
        href = (headline.get("href") or "").strip()
        if not name or not href:
            continue
        ts_el = card.select_one("[data-main-card-timestamp]")
        date = parse_timestamp(ts_el.get("data-main-card-timestamp")) if ts_el else ""
        location_el = card.select_one(".c-card-event--result__location")
        location = location_el.get_text(strip=True) if location_el else ""
        events.append(
            {
                "name": name,
                "url": urljoin(base_url + "/", href),
                "date": date,
                "location": location,
            }
        )
    return events


def parse_event_fights(html):
    """Parse a UFC.com event page into fight dicts, in page order.

    Returns [{name_a, name_b, weight_class, card_position, bout_order,
    winner}] where winner is 'a', 'b' or None. Fighter A is the first corner
    name on the page (blue corner body), fighter B the second (red). The first
    fight on the page (main event) gets the highest bout_order; skipped
    entries do not consume a bout_order (same numbering as before).
    """
    soup = BeautifulSoup(html, "html.parser")
    fight_els = soup.select(".c-listing-fight")
    total = len(fight_els)
    bout_order = total
    fights = []
    for index, fight_el in enumerate(fight_els):
        names = fight_el.select(".c-listing-fight__corner-name")
        if len(names) < 2:
            log.debug("fight #%d: fewer than two corner names, skipped", index + 1)
            continue
        name_a = fix_name(names[0].get_text(strip=True))
        name_b = fix_name(names[1].get_text(strip=True))
        if not name_a or not name_b or name_a == name_b:
            log.debug("fight #%d: unusable names %r / %r, skipped", index + 1, name_a, name_b)
            continue

        wc_el = fight_el.select_one(".c-listing-fight__class-text")
        weight_class = wc_el.get_text(strip=True) if wc_el else ""

        winner = None
        blue_body = fight_el.select_one(".c-listing-fight__corner-body--blue")
        red_body = fight_el.select_one(".c-listing-fight__corner-body--red")
        if blue_body and blue_body.select_one(".c-listing-fight__outcome--win"):
            winner = "a"
        elif red_body and red_body.select_one(".c-listing-fight__outcome--win"):
            winner = "b"

        fights.append(
            {
                "name_a": name_a,
                "name_b": name_b,
                "weight_class": weight_class,
                "card_position": "main" if bout_order > total // 2 else "prelim",
                "bout_order": bout_order,
                "winner": winner,
            }
        )
        bout_order -= 1
    return fights


# ---------------------------------------------------------------------------
# Idempotent upserts
# ---------------------------------------------------------------------------


def upsert_event(db, event):
    """Insert or update an event keyed by name. Returns (event_id, outcome).

    An empty scraped date or location never overwrites a known value.
    """
    row = db.execute(
        "SELECT id, date, location FROM events WHERE name = ?", (event["name"],)
    ).fetchone()
    if row is None:
        cur = db.execute(
            "INSERT INTO events (name, date, venue, location) VALUES (?, ?, '', ?)",
            (event["name"], event["date"], event["location"]),
        )
        return cur.lastrowid, "inserted"

    new_date = event["date"] or row["date"]
    new_location = event["location"] or row["location"]
    if (new_date, new_location) == (row["date"], row["location"]):
        return row["id"], "unchanged"
    db.execute(
        "UPDATE events SET date = ?, location = ?, updated_at = datetime('now') WHERE id = ?",
        (new_date, new_location, row["id"]),
    )
    return row["id"], "updated"


def upsert_fighter(db, name):
    """Insert the fighter if missing (name is UNIQUE) and return its id."""
    db.execute("INSERT OR IGNORE INTO fighters (name) VALUES (?)", (name,))
    return db.execute("SELECT id FROM fighters WHERE name = ?", (name,)).fetchone()["id"]


def upsert_fight(db, event_id, fight):
    """Insert or update one fight of an event. Returns 'inserted', 'updated'
    or 'unchanged'.

    The pairing is matched in either corner order so a corner swap on the
    site does not create a duplicate row. A known winner is never cleared.
    """
    a_id = upsert_fighter(db, fight["name_a"])
    b_id = upsert_fighter(db, fight["name_b"])
    winner_id = {"a": a_id, "b": b_id}.get(fight["winner"])

    row = db.execute(
        """SELECT id, weight_class, card_position, bout_order, winner_id FROM fights
           WHERE event_id = ?
             AND ((fighter_a_id = ? AND fighter_b_id = ?)
               OR (fighter_a_id = ? AND fighter_b_id = ?))
           ORDER BY id LIMIT 1""",
        (event_id, a_id, b_id, b_id, a_id),
    ).fetchone()

    if row is None:
        db.execute(
            """INSERT INTO fights (event_id, fighter_a_id, fighter_b_id, weight_class,
                                   card_position, bout_order, winner_id)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (event_id, a_id, b_id, fight["weight_class"], fight["card_position"],
             fight["bout_order"], winner_id),
        )
        return "inserted"

    new = (
        fight["weight_class"] or row["weight_class"],
        fight["card_position"],
        fight["bout_order"],
        winner_id if winner_id is not None else row["winner_id"],
    )
    old = (row["weight_class"], row["card_position"], row["bout_order"], row["winner_id"])
    if new == old:
        return "unchanged"
    db.execute(
        """UPDATE fights SET weight_class = ?, card_position = ?, bout_order = ?,
               winner_id = ?, updated_at = datetime('now')
           WHERE id = ?""",
        (*new, row["id"]),
    )
    return "updated"


def save_event_card(db, event_id, fights, stats):
    """Upsert every fight of one event, isolating failures per fight."""
    for fight in fights:
        try:
            with atomic(db):
                stats.record(upsert_fight(db, event_id, fight))
        except Exception:
            stats.record("failed")
            log.exception("fight %s vs %s: failed to save", fight.get("name_a"), fight.get("name_b"))


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------


def scrape_upcoming_events(db=None, client=None):
    """Scrape the event listing and each event's card. Returns RunStats."""
    stats = RunStats("events")
    fight_stats = RunStats("fights")
    client = client or HttpClient()
    own_db = db is None
    db = db or get_db()

    try:
        log.info("Fetching UFC event listing %s", config.UFC_EVENTS_URL)
        try:
            listing = client.get_text(config.UFC_EVENTS_URL)
        except FetchError as e:
            log.error("Failed to fetch events page: %s", e)
            stats.fatal = True
            return stats

        events = parse_event_listing(listing)
        log.info("Found %d events on listing page", len(events))
        if not events:
            log.warning("No events parsed; the listing markup may have changed")

        for event in events:
            try:
                with atomic(db):
                    event_id, outcome = upsert_event(db, event)
                stats.record(outcome)
            except Exception:
                stats.record("failed")
                log.exception("event %r: failed to save", event.get("name"))
                continue

            try:
                html = client.get_text(event["url"])
            except FetchError as e:
                log.warning("event %r: card fetch failed: %s", event["name"], e)
                fight_stats.record("failed")
                continue
            try:
                fights = parse_event_fights(html)
            except Exception:
                log.exception("event %r: card parse failed", event["name"])
                fight_stats.record("failed")
                continue
            log.info("%s: %d fights", event["name"], len(fights))
            save_event_card(db, event_id, fights, fight_stats)
    finally:
        if own_db:
            db.close()

    stats.notes.append(fight_stats.summary())
    # Fights failing wholesale (every card fetch failed) is a total failure too.
    if fight_stats.total_failure and stats.succeeded:
        stats.notes.append("every event card failed to load")
        stats.fatal = True
    return stats


def main():
    setup_logging()
    stats = scrape_upcoming_events()
    return stats.finish(log)


if __name__ == "__main__":
    sys.exit(main())
