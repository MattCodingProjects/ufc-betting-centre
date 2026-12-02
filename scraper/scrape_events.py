"""Scrape upcoming UFC events and their fight cards from UFC.com.

Writes: events (name, date, location, source_url), fighters (name only;
stats come from scrape_fighters.py) and fights (pairing, weight class, card
position, bout order, and once posted the winner and result method, round,
time and detail). A known winner or result field is never cleared by a later
scrape that lacks it.

Results pass: finished events leave the upcoming listing, so after the
listing run up to RESULTS_MAX_EVENTS events dated within the last
RESULTS_LOOKBACK_DAYS days that have a source_url and an unresolved fight are
re-fetched from that URL and only their results are updated (no fights are
added, changed or pruned).

The result selectors (c-listing-fight__result-text round / time / method and
the outcome--draw / outcome--no-contest markers) were written against a
synthetic fixture and are NOT verified against live ufc.com markup.

Keeping the data in step with the site:
  * Renamed events. UFC renames a Fight Night when its main event changes
    ("Alpha vs Beta" -> "Alpha vs Zeta"). An event whose name is new is
    matched to an existing upcoming event first by its UFC.com URL
    (events.source_url), then, for rows saved before that column existed, by
    the same date plus at least one shared bout; the match is renamed in
    place instead of inserting a duplicate.
  * Dropped fights. After a card is parsed, fights of that event that are no
    longer listed and have no winner are deleted with their predictions,
    recommended bets and social posts. Nothing is pruned when the card
    parsed no fights, a fight failed to save, or more than half the event's
    fights would go (more likely broken markup than a real card change).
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
# UFC.com selectors (shared with doctor.py, which checks them live)
# ---------------------------------------------------------------------------

# /events listing
LISTING_CARD_SEL = ".c-card-event--result"
LISTING_HEADLINE_SEL = ".c-card-event--result__headline a"
LISTING_TIMESTAMP_ATTR = "data-main-card-timestamp"
LISTING_TIMESTAMP_SEL = f"[{LISTING_TIMESTAMP_ATTR}]"
LISTING_LOCATION_SEL = ".c-card-event--result__location"
# event page (fight card and results)
FIGHT_SEL = ".c-listing-fight"
FIGHT_NAME_SEL = ".c-listing-fight__corner-name"
FIGHT_CLASS_SEL = ".c-listing-fight__class-text"
FIGHT_BLUE_SEL = ".c-listing-fight__corner-body--blue"
FIGHT_RED_SEL = ".c-listing-fight__corner-body--red"
FIGHT_WIN_SEL = ".c-listing-fight__outcome--win"
FIGHT_DRAW_SEL = ".c-listing-fight__outcome--draw"
FIGHT_NC_SEL = ".c-listing-fight__outcome--no-contest, .c-listing-fight__outcome--nc"
# kind is 'round', 'time' or 'method'
FIGHT_RESULT_SEL = ".c-listing-fight__result-text.{kind}"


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
    for card in soup.select(LISTING_CARD_SEL):
        headline = card.select_one(LISTING_HEADLINE_SEL)
        if not headline:
            continue
        # get_text(strip=True) without a separator, exactly as before: the
        # event name is the upsert key, so its extraction must stay stable.
        name = headline.get_text(strip=True)
        href = (headline.get("href") or "").strip()
        if not name or not href:
            continue
        ts_el = card.select_one(LISTING_TIMESTAMP_SEL)
        date = parse_timestamp(ts_el.get(LISTING_TIMESTAMP_ATTR)) if ts_el else ""
        location_el = card.select_one(LISTING_LOCATION_SEL)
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


# fights.result_method values (see database/migrations/0004_fight_results.sql).
KO_TKO, SUBMISSION, DECISION, DQ, DRAW, NO_CONTEST = (
    "KO/TKO", "Submission", "Decision", "DQ", "Draw", "No Contest",
)
RESULT_FIELDS = ("result_method", "result_round", "result_time", "result_detail")

# Short forms UFC.com and other sites use for decisions.
_DECISION_SHORT = {"u-dec": "Unanimous", "s-dec": "Split", "m-dec": "Majority"}
_TIME_RE = re.compile(r"^\d{1,2}:\d{2}$")
# 'KO/TKO - Punches', 'Decision \u2013 Split', 'Submission: Armbar'. A hyphen
# needs spaces around it so 'U-DEC' stays whole.
_METHOD_SEP = re.compile(r"\s+[-\u2013\u2014]\s+|\s*:\s*")


def _clean(text):
    return re.sub(r"\s+", " ", text or "").strip()


def normalize_method(text):
    """UFC.com method text -> (result_method, result_detail).

    'KO/TKO - Punches' -> ('KO/TKO', 'Punches'), 'Decision - Unanimous' ->
    ('Decision', 'Unanimous'), 'U-DEC' -> ('Decision', 'Unanimous'),
    'Submission' -> ('Submission', None). Text that names no known method
    (e.g. 'Could Not Continue') -> (None, text). Empty -> (None, None).

    A technical decision or draw keeps the word in the detail, which the
    bet grader reads ('goes the distance' loses on one): 'Technical Decision
    - Unanimous' -> ('Decision', 'Technical Unanimous'), 'Technical Draw' ->
    ('Draw', 'Technical').
    """
    text = _clean(text)
    if not text:
        return None, None
    parts = _METHOD_SEP.split(text, maxsplit=1)
    head_l = parts[0].strip().lower()
    detail = _clean(parts[1]) if len(parts) > 1 else None
    detail = detail or None
    if head_l in _DECISION_SHORT:
        return DECISION, detail or _DECISION_SHORT[head_l]
    if "no contest" in head_l or head_l in ("nc", "overturned"):
        return NO_CONTEST, detail
    if re.search(r"\btechnical\b", head_l) and ("draw" in head_l or "decision" in head_l):
        if not (detail and re.search(r"\btechnical\b", detail, re.IGNORECASE)):
            detail = f"Technical {detail}" if detail else "Technical"
        return (DRAW if "draw" in head_l else DECISION), detail
    if "draw" in head_l:
        return DRAW, detail
    if head_l == "dq" or "disqualif" in head_l:
        return DQ, detail
    if re.match(r"t?ko\b", head_l):
        return KO_TKO, detail
    if head_l.startswith("sub"):
        return SUBMISSION, detail
    if "decision" in head_l or head_l == "dec":
        return DECISION, detail
    return None, text


def parse_fight_result(fight_el, winner):
    """Result columns of one .c-listing-fight element (each None if absent).

    Round, time and method come from .c-listing-fight__result-text.round /
    .time / .method. When both corners carry an outcome--draw or
    outcome--no-contest marker and there is no winner, the method becomes
    Draw or No Contest and the method text moves to the detail.
    """
    def text_of(kind):
        el = fight_el.select_one(FIGHT_RESULT_SEL.format(kind=kind))
        return _clean(el.get_text(" ", strip=True)) if el else ""

    round_txt, time_txt, method_txt = text_of("round"), text_of("time"), text_of("method")
    m_round = re.search(r"\d+", round_txt)
    result = {
        "result_round": int(m_round.group()) if m_round else None,
        "result_time": time_txt if _TIME_RE.match(time_txt) else None,
    }
    method, detail = normalize_method(method_txt)
    if winner is None:
        if fight_el.select_one(FIGHT_NC_SEL):
            method, detail = NO_CONTEST, method_txt or None
        elif fight_el.select_one(FIGHT_DRAW_SEL):
            method, detail = DRAW, method_txt or None
    result["result_method"] = method
    result["result_detail"] = detail
    return result


def parse_event_fights(html):
    """Parse a UFC.com event page into fight dicts, in page order.

    Returns [{name_a, name_b, weight_class, card_position, bout_order,
    winner, result_method, result_round, result_time, result_detail}] where
    winner is 'a', 'b' or None and the result_* values are None until the
    fight has a posted result (see parse_fight_result). Fighter A is the first corner
    name on the page (blue corner body), fighter B the second (red). The first
    fight on the page (main event) gets the highest bout_order; skipped
    entries do not consume a bout_order (same numbering as before).
    """
    soup = BeautifulSoup(html, "html.parser")
    fight_els = soup.select(FIGHT_SEL)
    total = len(fight_els)
    bout_order = total
    fights = []
    for index, fight_el in enumerate(fight_els):
        names = fight_el.select(FIGHT_NAME_SEL)
        if len(names) < 2:
            log.debug("fight #%d: fewer than two corner names, skipped", index + 1)
            continue
        name_a = fix_name(names[0].get_text(strip=True))
        name_b = fix_name(names[1].get_text(strip=True))
        if not name_a or not name_b or name_a == name_b:
            log.debug("fight #%d: unusable names %r / %r, skipped", index + 1, name_a, name_b)
            continue

        wc_el = fight_el.select_one(FIGHT_CLASS_SEL)
        weight_class = wc_el.get_text(strip=True) if wc_el else ""

        winner = None
        blue_body = fight_el.select_one(FIGHT_BLUE_SEL)
        red_body = fight_el.select_one(FIGHT_RED_SEL)
        if blue_body and blue_body.select_one(FIGHT_WIN_SEL):
            winner = "a"
        elif red_body and red_body.select_one(FIGHT_WIN_SEL):
            winner = "b"

        fights.append(
            {
                "name_a": name_a,
                "name_b": name_b,
                "weight_class": weight_class,
                "card_position": "main" if bout_order > total // 2 else "prelim",
                "bout_order": bout_order,
                "winner": winner,
                **parse_fight_result(fight_el, winner),
            }
        )
        bout_order -= 1
    return fights


# ---------------------------------------------------------------------------
# Idempotent upserts
# ---------------------------------------------------------------------------


UPCOMING_SQL = "(date = '' OR date >= date('now', '-1 day'))"


def _pairing_ids(db, fights):
    """Scraped fights -> set of frozenset({fighter_a_id, fighter_b_id}) for
    the fighters already known (unknown names cannot match anything)."""
    pairs = set()
    for fight in fights or ():
        ids = []
        for name in (fight["name_a"], fight["name_b"]):
            row = db.execute("SELECT id FROM fighters WHERE name = ?", (name,)).fetchone()
            if row is None:
                break
            ids.append(row["id"])
        else:
            pairs.add(frozenset(ids))
    return pairs


def _event_pairings(db, event_id):
    return {
        frozenset((r["fighter_a_id"], r["fighter_b_id"]))
        for r in db.execute(
            "SELECT fighter_a_id, fighter_b_id FROM fights WHERE event_id = ?", (event_id,)
        )
    }


def find_renamed_event(db, event, fights=None):
    """Return the existing upcoming events row a newly named event is a
    rename of, or None.

    1. Same UFC.com URL (source_url): the URL survives a headline change.
    2. Only for rows saved before source_url existed (source_url IS NULL):
       same non-empty date AND at least one bout in common with the scraped
       card. The most overlapping candidate wins. Two unrelated cards on one
       date (e.g. a demo event) share no bout, so they are never merged.
    """
    cols = "id, name, date, location, source_url"
    url = event.get("url") or ""
    if url:
        row = db.execute(
            f"SELECT {cols} FROM events WHERE source_url = ? AND name != ? "
            f"AND {UPCOMING_SQL} ORDER BY id LIMIT 1",
            (url, event["name"]),
        ).fetchone()
        if row is not None:
            return row
    if not event.get("date") or not fights:
        return None
    scraped = _pairing_ids(db, fights)
    if not scraped:
        return None
    best, best_overlap = None, 0
    for row in db.execute(
        f"SELECT {cols} FROM events WHERE source_url IS NULL AND date = ? AND name != ? "
        f"AND {UPCOMING_SQL} ORDER BY id",
        (event["date"], event["name"]),
    ).fetchall():
        overlap = len(scraped & _event_pairings(db, row["id"]))
        if overlap > best_overlap:
            best, best_overlap = row, overlap
    return best


def upsert_event(db, event, fights=None):
    """Insert or update an event. Returns (event_id, outcome).

    Matched by name; a new name is matched to a renamed event (see
    find_renamed_event, which uses the scraped card `fights` when given) and
    that row is renamed in place. An empty scraped date or location never
    overwrites a known value; the event URL is stored in source_url.
    """
    url = event.get("url") or None
    row = db.execute(
        "SELECT id, name, date, location, source_url FROM events WHERE name = ? "
        "ORDER BY id LIMIT 1",
        (event["name"],),
    ).fetchone()
    if row is None:
        row = find_renamed_event(db, event, fights)
        if row is None:
            cur = db.execute(
                "INSERT INTO events (name, date, venue, location, source_url) "
                "VALUES (?, ?, '', ?, ?)",
                (event["name"], event["date"], event["location"], url),
            )
            return cur.lastrowid, "inserted"
        log.info("event %r renamed to %r on UFC.com; updating event %d in place",
                 row["name"], event["name"], row["id"])

    new = (
        event["name"],
        event["date"] or row["date"],
        event["location"] or row["location"],
        url or row["source_url"],
    )
    if new == (row["name"], row["date"], row["location"], row["source_url"]):
        return row["id"], "unchanged"
    db.execute(
        "UPDATE events SET name = ?, date = ?, location = ?, source_url = ?, "
        "updated_at = datetime('now') WHERE id = ?",
        (*new, row["id"]),
    )
    return row["id"], "updated"


def upsert_fighter(db, name):
    """Insert the fighter if missing (name is UNIQUE) and return its id."""
    db.execute("INSERT OR IGNORE INTO fighters (name) VALUES (?)", (name,))
    return db.execute("SELECT id FROM fighters WHERE name = ?", (name,)).fetchone()["id"]


def _find_fight_row(db, event_id, a_id, b_id):
    """The event's fight for this pairing, in either corner order, or None."""
    return db.execute(
        f"""SELECT id, weight_class, card_position, bout_order, winner_id,
                   {", ".join(RESULT_FIELDS)} FROM fights
           WHERE event_id = ?
             AND ((fighter_a_id = ? AND fighter_b_id = ?)
               OR (fighter_a_id = ? AND fighter_b_id = ?))
           ORDER BY id LIMIT 1""",
        (event_id, a_id, b_id, b_id, a_id),
    ).fetchone()


def _keep_known(new, old):
    """A scraped value replaces the stored one; a missing one never clears it."""
    return new if new is not None else old


# Results that have no winner. A scrape reporting one clears the stored
# winner (an overturned result must not keep crediting the old winner).
NO_WINNER_METHODS = (DRAW, NO_CONTEST)


def _merge_result(row, fight, winner_id):
    """(winner_id, *RESULT_FIELDS) after applying a scraped result to `row`."""
    if fight.get("result_method") in NO_WINNER_METHODS:
        merged_winner = None
    else:
        merged_winner = _keep_known(winner_id, row["winner_id"])
    return (
        merged_winner,
        *(_keep_known(fight.get(k), row[k]) for k in RESULT_FIELDS),
    )


def _old_result(row):
    return (row["winner_id"], *(row[k] for k in RESULT_FIELDS))


RESULT_SET_SQL = "winner_id = ?, " + "".join(f"{k} = ?, " for k in RESULT_FIELDS)


def upsert_fight(db, event_id, fight):
    """Insert or update one fight of an event. Returns 'inserted', 'updated'
    or 'unchanged'.

    The pairing is matched in either corner order so a corner swap on the
    site does not create a duplicate row. A known winner or result field is
    never cleared by a scrape that lacks it; only a Draw or No Contest result
    clears the winner.
    """
    a_id = upsert_fighter(db, fight["name_a"])
    b_id = upsert_fighter(db, fight["name_b"])
    winner_id = {"a": a_id, "b": b_id}.get(fight["winner"])
    if fight.get("result_method") in NO_WINNER_METHODS:
        winner_id = None

    row = _find_fight_row(db, event_id, a_id, b_id)
    if row is None:
        db.execute(
            f"""INSERT INTO fights (event_id, fighter_a_id, fighter_b_id, weight_class,
                                   card_position, bout_order, winner_id, {", ".join(RESULT_FIELDS)})
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (event_id, a_id, b_id, fight["weight_class"], fight["card_position"],
             fight["bout_order"], winner_id, *(fight.get(k) for k in RESULT_FIELDS)),
        )
        return "inserted"

    new = (
        fight["weight_class"] or row["weight_class"],
        fight["card_position"],
        fight["bout_order"],
        *_merge_result(row, fight, winner_id),
    )
    old = (row["weight_class"], row["card_position"], row["bout_order"], *_old_result(row))
    if new == old:
        return "unchanged"
    db.execute(
        f"""UPDATE fights SET weight_class = ?, card_position = ?, bout_order = ?,
               {RESULT_SET_SQL}updated_at = datetime('now')
           WHERE id = ?""",
        (*new, row["id"]),
    )
    return "updated"


def _fighter_id(db, name):
    row = db.execute("SELECT id FROM fighters WHERE name = ?", (name,)).fetchone()
    return row["id"] if row else None


def update_fight_result(db, event_id, fight):
    """Results-only update of an existing fight (results pass). Never inserts
    fighters or fights and never touches the pairing, weight class or order.
    Returns 'updated', 'unchanged' or 'skipped' (fight not in the DB)."""
    a_id, b_id = _fighter_id(db, fight["name_a"]), _fighter_id(db, fight["name_b"])
    if a_id is None or b_id is None:
        return "skipped"
    row = _find_fight_row(db, event_id, a_id, b_id)
    if row is None:
        return "skipped"
    winner_id = {"a": a_id, "b": b_id}.get(fight["winner"])
    new = _merge_result(row, fight, winner_id)
    if new == _old_result(row):
        return "unchanged"
    db.execute(
        f"UPDATE fights SET {RESULT_SET_SQL}updated_at = datetime('now') WHERE id = ?",
        (*new, row["id"]),
    )
    return "updated"


def save_event_card(db, event_id, fights, stats):
    """Upsert every fight of one event, isolating failures per fight.
    Returns the number of fights that failed to save."""
    failed = 0
    for fight in fights:
        try:
            with atomic(db):
                stats.record(upsert_fight(db, event_id, fight))
        except Exception:
            failed += 1
            stats.record("failed")
            log.exception("fight %s vs %s: failed to save", fight.get("name_a"), fight.get("name_b"))
    return failed


# Rows that reference fights(id). The schema has no ON DELETE action and the
# dashboard opens the database with foreign_keys = ON, so they go first.
FIGHT_DEPENDENTS = ("predictions", "recommended_bets", "social_posts", "odds_snapshots")


def prune_stale_fights(db, event_id, fights):
    """Delete fights of the event that the scraped card no longer lists and
    that have no result (no winner and no result method: a Draw or No Contest
    is a result too), with their dependent rows. A fight with manual odds
    (entered by the user) or with legs in the bet ledger (bet_legs) is never
    deleted. Returns rows deleted (fights), or 0 when pruning was skipped as
    unsafe."""
    if not fights:
        return 0
    listed = _pairing_ids(db, fights)
    if len(listed) < len(fights):
        return 0  # a listed fighter is unknown: the card was not fully saved
    rows = db.execute(
        "SELECT id, fighter_a_id, fighter_b_id, winner_id, result_method FROM fights "
        "WHERE event_id = ?",
        (event_id,),
    ).fetchall()
    stale = [
        r["id"] for r in rows
        if r["winner_id"] is None and r["result_method"] is None
        and frozenset((r["fighter_a_id"], r["fighter_b_id"])) not in listed
    ]
    if not stale:
        return 0
    if len(stale) * 2 > len(rows):
        log.warning(
            "event %d: %d of %d fights are no longer listed; not deleting them "
            "(the card may have parsed incompletely)", event_id, len(stale), len(rows),
        )
        return 0
    stale = [fid for fid in stale
             if not _has_manual_odds(db, event_id, fid) and not _has_bets(db, event_id, fid)]
    if not stale:
        return 0
    placeholders = ",".join("?" * len(stale))
    deleted = {}
    with atomic(db):
        for table in FIGHT_DEPENDENTS:
            deleted[table] = db.execute(
                f"DELETE FROM {table} WHERE fight_id IN ({placeholders})", stale).rowcount
        db.execute(f"DELETE FROM fights WHERE id IN ({placeholders})", stale)
    log.info("event %d: removed %d fight(s) no longer on the card: ids %s; "
             "dependent rows deleted: %s", event_id, len(stale), stale,
             ", ".join(f"{t}={n}" for t, n in deleted.items()))
    return len(stale)


def _has_manual_odds(db, event_id, fight_id):
    """True (and a warning is logged) when the fight has odds the user entered
    by hand (odds_snapshots.source = 'manual'). Pruning would destroy them, so
    such a fight is kept even when the card no longer lists it."""
    count = db.execute(
        "SELECT COUNT(*) FROM odds_snapshots WHERE fight_id = ? AND source = 'manual'",
        (fight_id,),
    ).fetchone()[0]
    if not count:
        return False
    names = db.execute(
        """SELECT fa.name, fb.name FROM fights f
           JOIN fighters fa ON fa.id = f.fighter_a_id
           JOIN fighters fb ON fb.id = f.fighter_b_id
           WHERE f.id = ?""", (fight_id,),
    ).fetchone()
    log.warning(
        "event %d: fight %d (%s vs %s) is no longer on the card but has %d manual "
        "odds row(s); not deleting it", event_id, fight_id, names[0], names[1], count,
    )
    return True


def _has_bets(db, event_id, fight_id):
    """True (and a warning is logged) when bets in the ledger have a leg on the
    fight. bet_legs is deliberately not in FIGHT_DEPENDENTS: deleting the fight
    would rewrite the user's betting history, so the fight is kept and the leg
    stays open until the user settles or voids it by hand."""
    has_table = db.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bet_legs'"
    ).fetchone()
    if not has_table:
        return False
    count = db.execute(
        "SELECT COUNT(*) FROM bet_legs WHERE fight_id = ?", (fight_id,)
    ).fetchone()[0]
    if not count:
        return False
    log.warning(
        "event %d: fight %d is no longer on the card but %d bet leg(s) in the ledger "
        "reference it; not deleting it (settle or void those bets on /ledger)",
        event_id, fight_id, count,
    )
    return True


# ---------------------------------------------------------------------------
# Results pass
# ---------------------------------------------------------------------------

# Finished events drop off the UFC.com upcoming listing, often before their
# results are complete. The results pass re-fetches the stored source_url of
# up to RESULTS_MAX_EVENTS events dated within the last RESULTS_LOOKBACK_DAYS
# days that still have a fight with neither a winner nor a result method.
RESULTS_LOOKBACK_DAYS = 4
RESULTS_MAX_EVENTS = 3


def events_needing_results(db, exclude_urls=(), limit=RESULTS_MAX_EVENTS,
                           lookback_days=RESULTS_LOOKBACK_DAYS):
    """Recent events with a source_url and an unresolved fight, newest first.
    Events whose URL is in exclude_urls (already fetched this run) are left
    out before the limit is applied."""
    rows = db.execute(
        """SELECT e.id, e.name, e.date, e.source_url FROM events e
            WHERE e.source_url IS NOT NULL AND e.source_url != ''
              AND e.date != '' AND e.date >= date('now', ?) AND e.date <= date('now')
              AND EXISTS (SELECT 1 FROM fights f WHERE f.event_id = e.id
                            AND f.winner_id IS NULL AND f.result_method IS NULL)
            ORDER BY e.date DESC, e.id DESC""",
        (f"-{int(lookback_days)} days",),
    ).fetchall()
    exclude = set(exclude_urls)
    return [r for r in rows if r["source_url"] not in exclude][:limit]


def refresh_recent_results(db, client, exclude_urls=()):
    """Run the results pass. Returns its RunStats ('results'): one outcome per
    fight on the re-fetched cards, a failed fetch or parse counts as failed."""
    stats = RunStats("results")
    for ev in events_needing_results(db, exclude_urls):
        log.info("results pass: %s (%s) %s", ev["name"], ev["date"], ev["source_url"])
        try:
            fights = parse_event_fights(client.get_text(ev["source_url"]))
        except FetchError as e:
            log.warning("results pass: %r fetch failed: %s", ev["name"], e)
            stats.record("failed")
            continue
        except Exception:
            log.exception("results pass: %r parse failed", ev["name"])
            stats.record("failed")
            continue
        for fight in fights:
            try:
                with atomic(db):
                    stats.record(update_fight_result(db, ev["id"], fight))
            except Exception:
                stats.record("failed")
                log.exception("results pass: %s vs %s failed to save",
                              fight.get("name_a"), fight.get("name_b"))
    return stats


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

        pruned = 0
        fetched_urls = set()
        for event in events:
            # The card is fetched first: a renamed event without a stored URL
            # is recognised by the bouts it shares with an existing event.
            fights = None
            fetched_urls.add(event["url"])
            try:
                html = client.get_text(event["url"])
            except FetchError as e:
                log.warning("event %r: card fetch failed: %s", event["name"], e)
                fight_stats.record("failed")
            else:
                try:
                    fights = parse_event_fights(html)
                except Exception:
                    log.exception("event %r: card parse failed", event["name"])
                    fight_stats.record("failed")

            try:
                with atomic(db):
                    event_id, outcome = upsert_event(db, event, fights)
                stats.record(outcome)
            except Exception:
                stats.record("failed")
                log.exception("event %r: failed to save", event.get("name"))
                continue

            if fights is None:
                continue
            log.info("%s: %d fights", event["name"], len(fights))
            if save_event_card(db, event_id, fights, fight_stats) == 0:
                try:
                    pruned += prune_stale_fights(db, event_id, fights)
                except Exception:
                    log.exception("event %r: failed to remove stale fights", event["name"])
        if pruned:
            stats.notes.append(f"removed {pruned} fight(s) no longer on their card")

        # Never fatal: a failed results fetch is logged in its own summary.
        try:
            results = refresh_recent_results(db, client, exclude_urls=fetched_urls)
            stats.notes.append(results.summary())
        except Exception:
            log.exception("results pass failed")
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
