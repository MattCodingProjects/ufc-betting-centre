"""Scrape critic predictions from BetMMA and MMA Junkie.

Tapology is intentionally skipped: their public consensus picks are not
visible until after the event closes for community voting, so they have
no value for predicting upcoming fights.

Writes predictions rows with source_type='critic'. Rows are replaced per
source (see SOURCE_ROW_FILTERS): a source's old rows for the event are
deleted and its new rows inserted only when that source was reached AND
returned at least one pick. A source that failed (e.g. BetMMA answering 503)
or came back empty (a bot-check page, no article yet) keeps its existing
rows, and rows from any other source are never touched.
"""

import logging
import re
import sys
from datetime import datetime

from bs4 import BeautifulSoup

from common import RunStats, atomic, get_db, setup_logging, strip_diacritics
from http_client import FetchError, HttpClient

log = logging.getLogger("scraper.critics")


# ---------------------------------------------------------------------------
# Fighter matching
# ---------------------------------------------------------------------------


def fold(text: str) -> str:
    """Lowercase and strip diacritics ('Rębecki' -> 'rebecki'): UFC.com keeps
    accents while BetMMA and MMA Junkie often print plain ASCII."""
    return strip_diacritics(text).lower()


def _last_name(full_name: str) -> str:
    parts = fold(full_name).strip().split()
    return parts[-1] if parts else ""


def match_fighter(picked: str, fight: dict):
    """Return (fighter_id, fighter_name) for the side of `fight` whose name
    matches `picked` best. Returns (None, None) if no confident match.

    `fight` is a dict with keys a_id, a_name, b_id, b_name.
    """
    p = fold(picked).strip()
    if not p:
        return None, None
    a, b = fold(fight["a_name"]), fold(fight["b_name"])
    # full-name exact
    if p == a:
        return fight["a_id"], fight["a_name"]
    if p == b:
        return fight["b_id"], fight["b_name"]
    # last-name match
    p_last = _last_name(picked)
    if p_last and p_last == _last_name(fight["a_name"]):
        return fight["a_id"], fight["a_name"]
    if p_last and p_last == _last_name(fight["b_name"]):
        return fight["b_id"], fight["b_name"]
    # substring (handles "Khamzat" vs "Khamzat Chimaev")
    if p in a or any(tok in a for tok in p.split()):
        return fight["a_id"], fight["a_name"]
    if p in b or any(tok in b for tok in p.split()):
        return fight["b_id"], fight["b_name"]
    return None, None


def _find_fight_pair(fights: list, a_name: str, b_name: str):
    a_l, b_l = _last_name(a_name), _last_name(b_name)
    for f in fights:
        fa, fb = _last_name(f["a_name"]), _last_name(f["b_name"])
        if {a_l, b_l} == {fa, fb}:
            return f
    return None


def _main_event_fight(fights: list):
    if not fights:
        return None
    return max(fights, key=lambda f: f.get("bout_order") or 0)


def _row(fight_id, source_name, picked_id, confidence, reasoning):
    return (fight_id, "critic", source_name, picked_id, confidence, reasoning)


# ---------------------------------------------------------------------------
# BetMMA (pure parsers)
# ---------------------------------------------------------------------------

BETMMA_FUTURE_URL = "https://www.betmma.tips/all_future_ufc_events.php"
BETMMA_TIPS_URL = "https://www.betmma.tips/free_ufc_betting_tips.php?Event={event_id}"


def parse_betmma_future_events(html: str) -> list:
    """BetMMA all-future-events page -> [{event_id, title, main_a, main_b, date_str}]."""
    out = []
    parts = re.split(r"<h3>", html or "")
    for p in parts[1:]:
        head = p[:6000]
        m_title = re.match(r"\s*([^<]+)", head)
        m_id = re.search(r"free_ufc_betting_tips\.php\?Event=(\d+)", head)
        m_date = re.search(
            r"takes place[^<]+?on\s+(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+\d{4})", head
        )
        names = re.findall(r"fighter_profile\.php\?FID=\d+&(?:amp;)?Name=([A-Za-z_\-]+)", head)
        if not m_id or len(names) < 2:
            continue
        out.append(
            {
                "event_id": int(m_id.group(1)),
                "title": (m_title.group(1).strip() if m_title else "").strip(),
                "main_a": names[0].replace("_", " "),
                "main_b": names[1].replace("_", " "),
                "date_str": m_date.group(1) if m_date else "",
            }
        )
    return out


def betmma_event_id_for(future_events: list, fights: list):
    """Match our event to a BetMMA Event_ID using the main-event surname pair."""
    main = _main_event_fight(fights)
    if not main:
        return None
    target = {_last_name(main["a_name"]), _last_name(main["b_name"])}
    for ev in future_events:
        cand = {_last_name(ev["main_a"]), _last_name(ev["main_b"])}
        if cand == target:
            return ev["event_id"]
    return None


def parse_betmma_tips(html: str, fights: list) -> list:
    """BetMMA tips page -> prediction row tuples for the matching fights.

    Each fight section is the <td> enclosing a ufc_betting_advice.php link.
    Inside it, '<em>Picking {Name} straight up</em>' labels are followed by
    handicapper links ('<img src=..positive_ROI..><a href="handle">Name</a>
    {units}u @{odds}'). Only positive-ROI handicappers are kept.
    """
    soup = BeautifulSoup(html or "", "html.parser")
    rows = []
    seen_ids = set()
    for a in soup.find_all("a", href=re.compile(r"ufc_betting_advice\.php")):
        container = a.find_parent("td")
        if not container or id(container) in seen_ids:
            continue
        seen_ids.add(id(container))

        fighter_links = container.select("a[href*='fighter_profile.php']")
        if len(fighter_links) < 2:
            continue
        fight = _find_fight_pair(
            fights,
            fighter_links[0].get_text(strip=True),
            fighter_links[1].get_text(strip=True),
        )
        if not fight:
            continue

        for em in container.find_all("em"):
            m = re.match(r"Picking\s+(.+?)\s+straight up", em.get_text(strip=True), re.I)
            if not m:
                continue
            picked_id, _ = match_fighter(m.group(1), fight)
            if not picked_id or em.parent is None:
                continue

            # Take the markup after this label up to the next <em>, so the
            # other side's handicappers are not attributed to this pick.
            section_html = str(em.parent)
            pieces = section_html.split(str(em), 1)
            if len(pieces) < 2:
                continue
            tail_soup = BeautifulSoup(pieces[1].split("<em>")[0], "html.parser")

            for hc in tail_soup.find_all("a"):
                handle = hc.get("href", "")
                # handicapper links are bare handles, not .php pages or full URLs
                if not handle or ".php" in handle or handle.startswith("http"):
                    continue
                display = hc.get_text(strip=True)
                if not display:
                    continue
                trailing = hc.next_sibling or ""
                if not isinstance(trailing, str):
                    trailing = str(trailing)
                m_odds = re.search(r"@\s*([0-9]+\.[0-9]+)", trailing)
                m_units = re.search(r"([0-9]+(?:\.[0-9]+)?)\s*u", trailing)
                prev_img = hc.find_previous_sibling("img")
                roi_src = prev_img.get("src", "") if prev_img else ""
                if "positive_ROI" not in roi_src:
                    continue  # cap noise: only positive-ROI handicappers

                confidence = 0.5
                if m_odds:
                    try:
                        odds = float(m_odds.group(1))
                        if odds > 0:
                            confidence = round(1.0 / odds, 4)  # implied probability
                    except ValueError:
                        pass

                units_txt = f" ({m_units.group(1)}u)" if m_units else ""
                rows.append(
                    _row(fight["id"], f"BetMMA: {display}", picked_id, confidence,
                         f"BetMMA handicapper pick{units_txt}")
                )
    return rows


# ---------------------------------------------------------------------------
# MMA Junkie (pure parsers)
# ---------------------------------------------------------------------------

DDG_URL = "https://duckduckgo.com/html/"

JUNKIE_URL_RE = re.compile(
    r"https?://mmajunkie\.usatoday\.com/story/sports/ufc/\d{4}/\d{2}/\d{2}/"
    r"[^\"<>\s&]+predictions-picks[^\"<>\s&]*"
)
NAME_CHARS = r"A-Za-zÀ-ÿ.\-' "


def _url_date(u: str):
    m = re.search(r"/(\d{4})/(\d{2})/(\d{2})/", u)
    if not m:
        return None
    try:
        return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def pick_junkie_article_url(search_html: str, event_date: str):
    """Pick the staff-picks article URL from DuckDuckGo HTML results.

    Prefers the article dated closest to the event, from 21 days before to
    1 day after it; falls back to the first match. Returns None if none.
    """
    full_urls = JUNKIE_URL_RE.findall(search_html or "")
    if not full_urls:
        return None
    try:
        event_dt = datetime.strptime(event_date or "", "%Y-%m-%d")
    except ValueError:
        event_dt = None
    if event_dt:
        scored = []
        for u in full_urls:
            d = _url_date(u)
            if not d:
                continue
            delta = (event_dt - d).days
            if -1 <= delta <= 21:
                scored.append((abs(delta), u))
        if scored:
            scored.sort()
            return scored[0][1]
    return full_urls[0]


def _parse_article_main_card_order(text: str, fights: list) -> list:
    """Identify the article's main-card fight headers in order.

    Headers look like 'Khamzat Chimaev vs. Sean Strickland' followed within
    three lines by 'Records:'. The line skip is lazy so a header binds to the
    nearest 'Records:' and cannot swallow the next fight's header.
    """
    ordered = []
    for fm in re.finditer(
        rf"^([{NAME_CHARS}]+?)\s+vs\.?\s+([{NAME_CHARS}]+?)\s*\n(?:.*\n){{0,3}}?Records:",
        text,
        re.M,
    ):
        fight = _find_fight_pair(fights, fm.group(1).strip(), fm.group(2).strip())
        if fight and fight not in ordered:
            ordered.append(fight)
    return ordered


def parse_mmajunkie_article(html: str, fights: list) -> list:
    """MMA Junkie staff-picks article -> prediction row tuples."""
    soup = BeautifulSoup(html or "", "html.parser")
    body = soup.select_one("article") or soup.select_one("main") or soup
    text = body.get_text("\n", strip=True)
    rows = []

    # ---- main-card individual staff picks ----
    #   Individual staff member picks, main card
    #   Readers 49-23:
    #   FighterA, FighterB, FighterC, ...
    sec_match = re.search(
        r"Individual staff member picks(?:,\s*main card)?\s*\n(.*?)(?:Preliminary card|$)",
        text,
        re.S | re.I,
    )
    main_card_fights = _parse_article_main_card_order(text, fights)
    if sec_match and main_card_fights:
        entries = re.findall(
            rf"^([{NAME_CHARS}]+?)\s+(\d{{1,3}}-\d{{1,3}})\s*:\s*\n([^\n]+)",
            sec_match.group(1),
            re.M,
        )
        for staff, _record, picks_csv in entries:
            staff = staff.strip()
            picks = [p.strip() for p in picks_csv.split(",") if p.strip()]
            for fight, pick in zip(main_card_fights, picks):
                picked_id, _ = match_fighter(pick, fight)
                if not picked_id:
                    continue
                source_name = (
                    "MMA Junkie Readers" if staff.lower() == "readers" else f"Junkie: {staff}"
                )
                rows.append(_row(fight["id"], source_name, picked_id, 0.5, "MMA Junkie staff pick"))

    # ---- prelim aggregate picks (no individual staff) ----
    #   FighterA vs FighterB:
    #   FighterA 7, FighterB 3
    prelim_match = re.search(
        r"Preliminary card picks(.*?)(?:\Z|For more on the card)", text, re.S | re.I
    )
    if prelim_match:
        for fm in re.finditer(
            rf"([{NAME_CHARS}]+?)\s+vs\.?\s+([{NAME_CHARS}]+?):\s*\n"
            rf"([{NAME_CHARS}]+?)\s+(\d+),\s*([{NAME_CHARS}]+?)\s+(\d+)",
            prelim_match.group(1),
        ):
            a_name, b_name, w_name, w_count, _l_name, l_count = fm.groups()
            fight = _find_fight_pair(fights, a_name, b_name)
            if not fight:
                continue
            w_n, l_n = int(w_count), int(l_count)
            total = w_n + l_n
            if total <= 0:
                continue
            picked_id, _ = match_fighter(w_name, fight)
            if not picked_id:
                continue
            rows.append(
                _row(fight["id"], "MMA Junkie Staff Consensus", picked_id,
                     round(w_n / total, 3), f"MMA Junkie prelim consensus ({w_n}-{l_n})")
            )
    return rows


def dedupe_rows(rows: list) -> list:
    """Drop repeated (fight, source, picked fighter) rows, keeping the first."""
    seen = set()
    out = []
    for row in rows:
        key = (row[0], row[2], row[3])
        if key in seen:
            continue
        seen.add(key)
        out.append(row)
    return out


# ---------------------------------------------------------------------------
# Network
# ---------------------------------------------------------------------------


class CriticSources:
    """Fetches the critic sources through one HttpClient, caching BetMMA's
    future-events index for the process."""

    def __init__(self, client):
        self.client = client
        self._betmma_future = None

    def betmma_future_events(self):
        if self._betmma_future is None:
            self._betmma_future = parse_betmma_future_events(
                self.client.get_text(BETMMA_FUTURE_URL)
            )
            log.info("betmma: %d future events indexed", len(self._betmma_future))
        return self._betmma_future

    def betmma_rows(self, event, fights):
        event_id = betmma_event_id_for(self.betmma_future_events(), fights)
        if not event_id:
            log.info("betmma: no event match for %r", event["name"])
            return []
        log.info("betmma: event %r -> Event=%s", event["name"], event_id)
        rows = parse_betmma_tips(
            self.client.get_text(BETMMA_TIPS_URL.format(event_id=event_id)), fights
        )
        log.info("betmma: %d picks for %r", len(rows), event["name"])
        return rows

    def mmajunkie_rows(self, event, fights):
        query = f"site:mmajunkie.usatoday.com {event['name']} predictions picks mma betting"
        search_html = self.client.get_text(
            DDG_URL, params={"q": query}, headers={"Accept": "text/html"}
        )
        url = pick_junkie_article_url(search_html, event["date"])
        if not url:
            log.info("junkie: no article found for %r", event["name"])
            return []
        log.info("junkie: article -> %s", url)
        rows = parse_mmajunkie_article(self.client.get_text(url), fights)
        log.info("junkie: %d picks for %r", len(rows), event["name"])
        return rows


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------


def upcoming_events(db):
    return db.execute(
        "SELECT id, name, date FROM events "
        "WHERE date >= date('now','-1 day') AND date <= date('now','+45 days') "
        "ORDER BY date ASC"
    ).fetchall()


def event_fights(db, event_id):
    rows = db.execute(
        """SELECT f.id, fa.id AS a_id, fa.name AS a_name,
                  fb.id AS b_id, fb.name AS b_name, f.bout_order
             FROM fights f
             JOIN fighters fa ON f.fighter_a_id = fa.id
             JOIN fighters fb ON f.fighter_b_id = fb.id
            WHERE f.event_id = ?
            ORDER BY f.bout_order DESC""",
        (event_id,),
    ).fetchall()
    return [dict(r) for r in rows]


# source label -> SQL condition matching the source_name values that source
# writes (see parse_betmma_tips and parse_mmajunkie_article).
SOURCE_ROW_FILTERS = {
    "betmma": "source_name LIKE 'BetMMA:%'",
    "junkie": (
        "(source_name LIKE 'Junkie:%' "
        "OR source_name IN ('MMA Junkie Readers', 'MMA Junkie Staff Consensus'))"
    ),
}


def replace_critic_rows(db, fight_ids, rows_by_source):
    """Replace, per source, the critic predictions of the given fights.

    rows_by_source maps a SOURCE_ROW_FILTERS label to that source's new rows.
    Only the listed sources lose their old rows; everything happens in one
    transaction.
    """
    with atomic(db):
        for label, rows in rows_by_source.items():
            if fight_ids:
                placeholders = ",".join("?" * len(fight_ids))
                db.execute(
                    f"DELETE FROM predictions WHERE source_type='critic' "
                    f"AND {SOURCE_ROW_FILTERS[label]} AND fight_id IN ({placeholders})",
                    list(fight_ids),
                )
            db.executemany(
                "INSERT INTO predictions "
                "(fight_id, source_type, source_name, picked_fighter_id, confidence, reasoning) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                rows,
            )


def scrape_critics(db=None, client=None):
    stats = RunStats("critics")
    sources = CriticSources(client or HttpClient())
    own_db = db is None
    db = db or get_db()
    source_ok = source_failed = 0
    try:
        events = upcoming_events(db)
        log.info("Scraping critic predictions (BetMMA + MMA Junkie) for %d events", len(events))
        for ev in events:
            event = {"id": ev["id"], "name": ev["name"], "date": ev["date"]}
            log.info("--- %s (%s) ---", event["name"], event["date"])
            fights = event_fights(db, event["id"])
            if not fights:
                log.info("no fights in DB; skipping")
                stats.record("skipped")
                continue

            rows_by_source, reached = {}, 0
            for label, fetch in (("betmma", sources.betmma_rows), ("junkie", sources.mmajunkie_rows)):
                try:
                    rows = dedupe_rows(fetch(event, fights))
                    reached += 1
                except FetchError as e:
                    log.warning("%s: fetch failed: %s; keeping its existing picks", label, e)
                    continue
                except Exception:
                    log.exception("%s: unexpected error; keeping its existing picks", label)
                    continue
                if rows:
                    rows_by_source[label] = rows
                else:
                    log.warning("%s: reached but no picks parsed for %r; keeping its existing picks",
                                label, event["name"])
            source_ok += reached
            source_failed += 2 - reached

            if reached == 0:
                log.warning("no source reachable for %r; keeping existing critic picks", event["name"])
                stats.record("failed")
                continue
            if not rows_by_source:
                stats.record("unchanged")
                continue

            try:
                replace_critic_rows(db, [f["id"] for f in fights], rows_by_source)
            except Exception:
                log.exception("failed to save critic picks for %r", event["name"])
                stats.record("failed")
                continue
            n_rows = sum(len(r) for r in rows_by_source.values())
            stats.inserted += n_rows
            stats.record("updated")  # one event refreshed
            log.info("inserted %d critic rows (%s)", n_rows, ", ".join(sorted(rows_by_source)))
    finally:
        if own_db:
            db.close()
    stats.notes.append(f"critic sources: reached={source_ok} failed={source_failed}")
    return stats


def main():
    setup_logging()
    return scrape_critics().finish(log)


if __name__ == "__main__":
    sys.exit(main())
