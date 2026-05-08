import sys
import io
import sqlite3
import re
import time
import unicodedata
import requests
from bs4 import BeautifulSoup
from config import DB_PATH, SCRAPE_DELAY

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8")


def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
}


def scrape_fighter_stats():
    """Scrape detailed stats for fighters from the next upcoming event."""
    db = get_db()
    # Only update fighters from the next upcoming event who haven't been updated yet
    fighters = db.execute(
        """SELECT DISTINCT fi.id, fi.name FROM fighters fi
           JOIN fights f ON fi.id = f.fighter_a_id OR fi.id = f.fighter_b_id
           WHERE f.event_id = (
               SELECT id FROM events WHERE date >= date('now', '-1 day')
               ORDER BY date ASC LIMIT 1
           )
           AND fi.updated_at = fi.created_at"""
    ).fetchall()

    print(f"Updating stats for {len(fighters)} fighters from UFC.com...")

    for fighter in fighters:
        time.sleep(SCRAPE_DELAY)
        update_fighter_from_ufc(db, fighter["id"], fighter["name"])

    db.close()


def name_to_slug(name):
    """Convert 'Mateusz Rębecki' to 'mateusz-rebecki' for UFC.com URLs."""
    # Strip diacritics: ę -> e, á -> a, etc.
    folded = unicodedata.normalize("NFKD", name)
    folded = "".join(c for c in folded if not unicodedata.combining(c))
    slug = folded.lower().strip()
    slug = re.sub(r"[^a-z0-9\s-]", "", slug)
    slug = re.sub(r"\s+", "-", slug)
    return slug


def update_fighter_from_ufc(db, fighter_id, name):
    """Fetch fighter stats from UFC.com athlete page."""
    slug = name_to_slug(name)
    url = f"https://www.ufc.com/athlete/{slug}"
    print(f"  Fetching {name} ({url})...")

    try:
        resp = requests.get(url, headers=HEADERS, timeout=15)
        if resp.status_code == 404:
            print(f"  Not found on UFC.com: {name}")
            # Mark as updated so we don't retry
            db.execute(
                "UPDATE fighters SET updated_at = datetime('now') WHERE id = ?",
                (fighter_id,),
            )
            db.commit()
            return
        resp.raise_for_status()
    except requests.RequestException as e:
        print(f"  Failed to fetch {name}: {e}")
        return

    soup = BeautifulSoup(resp.text, "html.parser")
    updates = {}

    # Bio fields
    bio_fields = soup.select(".c-bio__field")
    for field in bio_fields:
        label_el = field.select_one(".c-bio__label")
        value_el = field.select_one(".c-bio__text")
        if not label_el or not value_el:
            continue
        label = label_el.get_text(strip=True).lower()
        value = value_el.get_text(strip=True)

        if label == "height" and value:
            # UFC.com gives height in inches (e.g. "74.00")
            try:
                inches = float(value)
                feet = int(inches // 12)
                remaining = int(inches % 12)
                updates["height"] = f"{feet}'{remaining}\""
            except ValueError:
                updates["height"] = value
        elif label == "reach" and value:
            try:
                updates["reach"] = f'{int(float(value))}"'
            except ValueError:
                updates["reach"] = value
        elif label == "fighting style" and value:
            updates["stance"] = value
        elif label == "age" and value:
            pass  # We don't store age directly, we use dob

    # Record from hero profile (format: "15-0-0 (W-L-D)")
    record_el = soup.select_one(".hero-profile__division-body")
    if record_el:
        record_text = record_el.get_text(strip=True)
        match = re.match(r"(\d+)-(\d+)-(\d+)", record_text)
        if match:
            updates["record_wins"] = int(match.group(1))
            updates["record_losses"] = int(match.group(2))
            updates["record_draws"] = int(match.group(3))

    # Performance stats from stat compare groups
    stat_groups = soup.select(".c-stat-compare__group")
    for group in stat_groups:
        label_el = group.select_one(".c-stat-compare__label")
        number_el = group.select_one(".c-stat-compare__number")
        if not label_el or not number_el:
            continue
        label = label_el.get_text(strip=True).lower()
        value = number_el.get_text(strip=True).replace("%", "")

        try:
            num = float(value)
        except ValueError:
            continue

        if "sig. str. landed" in label:
            updates["sig_strikes_per_min"] = num
        elif "sig. str. absorbed" in label:
            updates["strikes_absorbed_per_min"] = num
        elif "sig. str. defense" in label:
            pass  # We don't have this column but could add
        elif "takedown avg" in label:
            updates["takedown_avg"] = num
        elif "submission avg" in label:
            updates["submission_avg"] = num
        elif "takedown defense" in label:
            updates["takedown_defense"] = num

    # Striking & takedown accuracy from circle chart percentages
    # First circle = striking accuracy, second = takedown accuracy
    accuracy_els = soup.select(".e-chart-circle__percent")
    if len(accuracy_els) >= 1:
        val = accuracy_els[0].get_text(strip=True).replace("%", "")
        try:
            updates["striking_accuracy"] = float(val)
        except ValueError:
            pass
    if len(accuracy_els) >= 2:
        val = accuracy_els[1].get_text(strip=True).replace("%", "")
        try:
            updates["takedown_accuracy"] = float(val)
        except ValueError:
            pass

    # Photo
    photo_el = soup.select_one(".hero-profile__image, .c-hero__image img, img.image-style-event-results-athlete-headshot")
    if photo_el:
        src = photo_el.get("src", "")
        if src and src.startswith("http"):
            updates["photo_url"] = src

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
        # Mark as updated so we don't retry
        db.execute(
            "UPDATE fighters SET updated_at = datetime('now') WHERE id = ?",
            (fighter_id,),
        )
        db.commit()
        print(f"  No data extracted for {name}")


if __name__ == "__main__":
    scrape_fighter_stats()
