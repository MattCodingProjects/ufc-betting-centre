"""Fill in fighter stats (record, physicals, striking/grappling rates, photo)
from UFC.com athlete pages for the fighters of the next upcoming event.

Fetched: fighters never checked (updated_at = created_at), fighters
checked but still without any stats (see NO_STATS_SQL) whose last check is
older than config.FIGHTER_RECHECK_DAYS, and fighters with stats whose last
fetch is older than config.FIGHTER_STATS_MAX_AGE_DAYS (stale stats). A 404
or a page with no usable data marks the fighter as checked so it is not
retried on every run and keeps any stats it already has; network failures
leave it for the next run.
"""

import logging
import re
import sys

from bs4 import BeautifulSoup

import config
from common import NEXT_EVENT_SQL, RunStats, atomic, get_db, setup_logging, strip_diacritics
from http_client import FetchError, HttpClient

log = logging.getLogger("scraper.fighters")


# UFC.com athlete page selectors (shared with doctor.py, which checks them live)
BIO_FIELD_SEL = ".c-bio__field"
BIO_LABEL_SEL = ".c-bio__label"
BIO_TEXT_SEL = ".c-bio__text"
RECORD_SEL = ".hero-profile__division-body"
RECORD_RE = re.compile(r"(\d+)-(\d+)-(\d+)")
STAT_GROUP_SEL = ".c-stat-compare__group"
STAT_LABEL_SEL = ".c-stat-compare__label"
STAT_NUMBER_SEL = ".c-stat-compare__number"
ACCURACY_SEL = ".e-chart-circle__percent"
PHOTO_SEL = ".hero-profile__image, .c-hero__image img, img.image-style-event-results-athlete-headshot"

# Columns parse_fighter_page may set; used to whitelist the dynamic UPDATE.
FIGHTER_COLUMNS = frozenset(
    {
        "height", "reach", "stance", "record_wins", "record_losses", "record_draws",
        "sig_strikes_per_min", "strikes_absorbed_per_min", "takedown_avg",
        "submission_avg", "takedown_defense", "striking_accuracy",
        "takedown_accuracy", "photo_url",
    }
)


# "Has no stats": every column parse_fighter_page can fill is still at its
# schema default (record 0-0-0, everything else NULL).
NO_STATS_SQL = " AND ".join(
    f"fi.{c} = 0" if c.startswith("record_") else f"fi.{c} IS NULL"
    for c in sorted(FIGHTER_COLUMNS)
)


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------


def name_to_slug(name):
    """Convert 'Mateusz Rębecki' to 'mateusz-rebecki' for UFC.com URLs."""
    # Strip diacritics: ę -> e, á -> a, ł -> l, etc.
    slug = strip_diacritics(name).lower().strip()
    slug = re.sub(r"[^a-z0-9\s-]", "", slug)
    slug = re.sub(r"\s+", "-", slug)
    return slug


def athlete_url(name):
    return f"{config.UFC_BASE_URL}/athlete/{name_to_slug(name)}"


def format_height(value):
    """UFC.com height in inches ('74.00') -> 6'2\". Non-numeric text is kept."""
    try:
        inches = float(value)
    except (TypeError, ValueError):
        return value
    return f"{int(inches // 12)}'{int(inches % 12)}\""


def format_reach(value):
    """UFC.com reach in inches ('76.00') -> 76\". Non-numeric text is kept."""
    try:
        return f'{int(float(value))}"'
    except (TypeError, ValueError):
        return value


def _percent_number(text):
    try:
        return float((text or "").strip().replace("%", ""))
    except ValueError:
        return None


def parse_fighter_page(html):
    """Parse a UFC.com athlete page into a dict of fighters-table columns.

    Missing sections are simply absent from the result.
    """
    soup = BeautifulSoup(html, "html.parser")
    updates = {}

    # Bio fields
    for field_el in soup.select(BIO_FIELD_SEL):
        label_el = field_el.select_one(BIO_LABEL_SEL)
        value_el = field_el.select_one(BIO_TEXT_SEL)
        if not label_el or not value_el:
            continue
        label = label_el.get_text(strip=True).lower()
        value = value_el.get_text(strip=True)
        if not value:
            continue
        if label == "height":
            updates["height"] = format_height(value)
        elif label == "reach":
            updates["reach"] = format_reach(value)
        elif label == "fighting style":
            updates["stance"] = value
        # "age" is not stored (the schema keeps dob, which this page lacks).

    # Record from hero profile (format: "15-0-0 (W-L-D)")
    record_el = soup.select_one(RECORD_SEL)
    if record_el:
        match = RECORD_RE.match(record_el.get_text(strip=True))
        if match:
            updates["record_wins"] = int(match.group(1))
            updates["record_losses"] = int(match.group(2))
            updates["record_draws"] = int(match.group(3))

    # Performance stats from stat compare groups
    for group in soup.select(STAT_GROUP_SEL):
        label_el = group.select_one(STAT_LABEL_SEL)
        number_el = group.select_one(STAT_NUMBER_SEL)
        if not label_el or not number_el:
            continue
        label = label_el.get_text(strip=True).lower()
        num = _percent_number(number_el.get_text(strip=True))
        if num is None:
            continue
        if "sig. str. landed" in label:
            updates["sig_strikes_per_min"] = num
        elif "sig. str. absorbed" in label:
            updates["strikes_absorbed_per_min"] = num
        elif "sig. str. defense" in label:
            pass  # no column for this yet
        elif "takedown avg" in label:
            updates["takedown_avg"] = num
        elif "submission avg" in label:
            updates["submission_avg"] = num
        elif "takedown defense" in label:
            updates["takedown_defense"] = num

    # Striking & takedown accuracy from circle chart percentages:
    # first circle = striking accuracy, second = takedown accuracy.
    accuracy_els = soup.select(ACCURACY_SEL)
    for column, el in zip(("striking_accuracy", "takedown_accuracy"), accuracy_els):
        num = _percent_number(el.get_text(strip=True))
        if num is not None:
            updates[column] = num

    # Photo
    photo_el = soup.select_one(PHOTO_SEL)
    if photo_el:
        src = (photo_el.get("src") or "").strip()
        if src.startswith("http"):
            updates["photo_url"] = src

    return updates


# ---------------------------------------------------------------------------
# DB
# ---------------------------------------------------------------------------


def _days_ago(days):
    return f"-{max(int(days), 0)} days"


def fighters_to_update(db, recheck_days=None, max_age_days=None):
    """Fighters of the next event that are due: never checked; checked with
    no stats at all more than `recheck_days` days ago; or with stats last
    fetched more than `max_age_days` days ago."""
    recheck = config.FIGHTER_RECHECK_DAYS if recheck_days is None else recheck_days
    max_age = config.FIGHTER_STATS_MAX_AGE_DAYS if max_age_days is None else max_age_days
    return db.execute(
        f"""SELECT DISTINCT fi.id, fi.name FROM fighters fi
            JOIN fights f ON fi.id = f.fighter_a_id OR fi.id = f.fighter_b_id
            WHERE f.event_id = ({NEXT_EVENT_SQL})
              AND (fi.updated_at = fi.created_at
                   OR ({NO_STATS_SQL} AND fi.updated_at <= datetime('now', ?))
                   OR (NOT ({NO_STATS_SQL}) AND fi.updated_at <= datetime('now', ?)))
            ORDER BY fi.id""",
        (_days_ago(recheck), _days_ago(max_age)),
    ).fetchall()


def apply_fighter_updates(db, fighter_id, updates):
    """Write parsed columns (or just touch updated_at) for one fighter.

    updated_at is forced past created_at: fighters_to_update() selects rows
    where the two are equal, and a fighter created and checked within the
    same second would otherwise be fetched again on every run.
    """
    updates = {k: v for k, v in updates.items() if k in FIGHTER_COLUMNS}
    set_clause = "".join(f"{k} = ?, " for k in updates)
    db.execute(
        f"""UPDATE fighters SET {set_clause}
                updated_at = MAX(datetime('now'), datetime(created_at, '+1 second'))
            WHERE id = ?""",
        [*updates.values(), fighter_id],
    )


def mark_checked(db, fighter_id):
    apply_fighter_updates(db, fighter_id, {})


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------


def update_fighter_from_ufc(db, client, fighter_id, name, stats):
    url = athlete_url(name)
    log.info("Fetching %s (%s)", name, url)
    try:
        html = client.get_text(url)
    except FetchError as e:
        if e.status_code == 404:
            log.warning("Not found on UFC.com: %s", name)
            with atomic(db):
                mark_checked(db, fighter_id)
            stats.record("skipped")
        else:
            log.warning("Failed to fetch %s: %s", name, e)
            stats.record("failed")
        return

    updates = parse_fighter_page(html)
    with atomic(db):
        apply_fighter_updates(db, fighter_id, updates)
    if updates:
        log.info("Updated %s: %s", name, sorted(updates))
        stats.record("updated")
    else:
        log.warning("No data extracted for %s (marked as checked)", name)
        stats.record("skipped")


def scrape_fighter_stats(db=None, client=None):
    stats = RunStats("fighters")
    client = client or HttpClient()
    own_db = db is None
    db = db or get_db()
    try:
        fighters = fighters_to_update(db)
        log.info("Updating stats for %d fighters from UFC.com", len(fighters))
        for fighter in fighters:
            try:
                update_fighter_from_ufc(db, client, fighter["id"], fighter["name"], stats)
            except Exception:
                stats.record("failed")
                log.exception("fighter %r: unexpected error", fighter["name"])
    finally:
        if own_db:
            db.close()
    return stats


def main():
    setup_logging()
    return scrape_fighter_stats().finish(log)


if __name__ == "__main__":
    sys.exit(main())
