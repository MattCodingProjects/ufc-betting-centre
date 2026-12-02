"""Scrape critic predictions from BetMMA and MMA Junkie.

Tapology is intentionally skipped: their public consensus picks are not
visible until after the event closes for community voting, so they have
no value for predicting upcoming fights.

Writes predictions rows with source_type='critic'. Rows are replaced per
source (see SOURCE_ROW_FILTERS): a source's old rows for the event are
deleted and its new rows inserted only when that source was reached AND
returned at least one pick. A source that failed (e.g. BetMMA answering 503)
or came back empty (a bot-check page, no article yet) keeps its existing
rows, and rows from any other source are never touched. BetMMA rows carry the
price the handicapper quoted in predictions.odds_decimal.

Also appends BetMMA consensus prices to odds_snapshots: per fight side, the
median of every handicapper price quoted for that side (source 'betmma',
market 'moneyline', selection 'ml:<fighter_id>', book 'BetMMA consensus').
Snapshots are history, never replaced: a side gets a new row only when its
median moved by at least CONSENSUS_MIN_CHANGE since its last BetMMA row.
"""

import logging
import re
import statistics
import sys
from datetime import datetime
from urllib.parse import unquote

from bs4 import BeautifulSoup

from common import RunStats, atomic, get_db, setup_logging, strip_diacritics
from http_client import FetchError, HttpClient
from selection import moneyline_selection

log = logging.getLogger("scraper.critics")


# ---------------------------------------------------------------------------
# Fighter matching
# ---------------------------------------------------------------------------


def fold(text: str) -> str:
    """Lowercase and strip diacritics ('Rębecki' -> 'rebecki'): UFC.com keeps
    accents while BetMMA and MMA Junkie often print plain ASCII."""
    return strip_diacritics(text).lower()


# Generational suffixes, dropped from the end of a name: 'Khalil Rountree Jr.'
# is the same fighter as 'Khalil Rountree'. Only trailing tokens go, so
# 'Junior dos Santos' keeps his first name.
NAME_SUFFIXES = frozenset({"jr", "sr", "junior", "ii", "iii", "iv"})


def name_tokens(name: str) -> list:
    """Whole name tokens, folded: 'Caspian Calloway-Reyes' -> ['caspian',
    'calloway', 'reyes'], "Sean O'Malley" -> ['sean', 'omalley'], 'Jose Aldo
    Junior' -> ['jose', 'aldo']. Apostrophes and periods are dropped inside a
    token, hyphens split it, trailing generational suffixes are dropped."""
    folded = re.sub(r"['\u2019.]", "", fold(name))
    tokens = re.findall(r"[a-z0-9]+", folded)
    while len(tokens) > 1 and tokens[-1] in NAME_SUFFIXES:
        tokens.pop()
    return tokens


def _surname(name: str) -> str:
    """Last name token (suffixes dropped), '' for an empty name."""
    tokens = name_tokens(name)
    return tokens[-1] if tokens else ""


def _token_runs(tokens: list) -> set:
    """Every run of consecutive tokens, joined: ['sean', 'o', 'malley'] ->
    {'sean', 'o', 'malley', 'seano', 'omalley', 'seanomalley'}."""
    return {"".join(tokens[i:j]) for i in range(len(tokens))
            for j in range(i + 1, len(tokens) + 1)}


def _unique_side(fight: dict, test):
    """(id, name) of the single side for which test(side_name) is true, else
    (None, None): a pick that fits both sides is ambiguous."""
    hits = [side for side in ("a", "b") if test(fight[f"{side}_name"])]
    if len(hits) != 1:
        return None, None
    side = hits[0]
    return fight[f"{side}_id"], fight[f"{side}_name"]


def match_fighter(picked: str, fight: dict):
    """Return (fighter_id, fighter_name) for the side of `fight` whose name
    matches `picked`. Returns (None, None) if no confident match.

    Rules are tried in order; the first that fits exactly one side wins (a
    rule that fits both sides is ambiguous and the next rule is tried):
      1. the whole name (folded, whitespace-normalised) is equal;
      2. the surname (last name token) is equal;
      3. every token of the pick is a whole token of the name, so 'Khamzat'
         matches 'Khamzat Chimaev' and 'Reyes' matches 'Calloway-Reyes';
      4. the pick with its spaces removed equals a run of whole name tokens
         joined, so 'O Malley' matches "Sean O'Malley" (and 'OMalley'
         matches 'Sean O Malley').
    Matching is on whole tokens only: 'Dan' does not match 'Jordan', 'Max'
    does not match 'Maxim'. Accents are folded ('Rebecki' == 'Rębecki') and
    generational suffixes ignored ('Rountree Jr.' == 'Rountree').

    `fight` is a dict with keys a_id, a_name, b_id, b_name.
    """
    p_tokens = name_tokens(picked)
    if not p_tokens:
        return None, None
    rules = (
        lambda name: name_tokens(name) == p_tokens,
        lambda name: (name_tokens(name) or [None])[-1] == p_tokens[-1],
        lambda name: set(p_tokens) <= set(name_tokens(name)),
        lambda name: "".join(p_tokens) in _token_runs(name_tokens(name)),
    )
    for rule in rules:
        found = _unique_side(fight, rule)
        if found[0] is not None:
            return found
    return None, None


def _find_fight_pair(fights: list, a_name: str, b_name: str):
    """The fight whose two surnames are those of a_name and b_name."""
    target = {_surname(a_name), _surname(b_name)}
    for f in fights:
        if {_surname(f["a_name"]), _surname(f["b_name"])} == target:
            return f
    return None


def _main_event_fight(fights: list):
    if not fights:
        return None
    return max(fights, key=lambda f: f.get("bout_order") or 0)


def _row(fight_id, source_name, picked_id, confidence, reasoning, odds_decimal=None):
    """predictions row tuple, in INSERT_PREDICTION column order."""
    return (fight_id, "critic", source_name, picked_id, confidence, reasoning, odds_decimal)


# ---------------------------------------------------------------------------
# BetMMA (pure parsers)
# ---------------------------------------------------------------------------

BETMMA_FUTURE_URL = "https://www.betmma.tips/all_future_ufc_events.php"
BETMMA_TIPS_URL = "https://www.betmma.tips/free_ufc_betting_tips.php?Event={event_id}"


# Patterns the BetMMA parsers use (shared with doctor.py, which checks them live).
BETMMA_SECTION_SPLIT_RE = re.compile(r"<h3>")
BETMMA_TITLE_RE = re.compile(r"\s*([^<]+)")
BETMMA_EVENT_LINK_RE = re.compile(r"free_ufc_betting_tips\.php\?Event=(\d+)")
BETMMA_DATE_RE = re.compile(
    r"takes place[^<]+?on\s+(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+\d{4})"
)
BETMMA_PROFILE_NAME_RE = re.compile(r"fighter_profile\.php\?FID=\d+&(?:amp;)?Name=([A-Za-z_\-]+)")
BETMMA_ADVICE_LINK_RE = re.compile(r"ufc_betting_advice\.php")
BETMMA_FIGHTER_LINK_SEL = "a[href*='fighter_profile.php']"
BETMMA_PICK_RE = re.compile(r"Picking\s+(.+?)\s+straight up", re.I)
BETMMA_ODDS_RE = re.compile(r"@\s*([0-9]+\.[0-9]+)")
BETMMA_UNITS_RE = re.compile(r"([0-9]+(?:\.[0-9]+)?)\s*u")


def parse_betmma_future_events(html: str) -> list:
    """BetMMA all-future-events page -> [{event_id, title, main_a, main_b, date_str}]."""
    out = []
    parts = BETMMA_SECTION_SPLIT_RE.split(html or "")
    for p in parts[1:]:
        head = p[:6000]
        m_title = BETMMA_TITLE_RE.match(head)
        m_id = BETMMA_EVENT_LINK_RE.search(head)
        m_date = BETMMA_DATE_RE.search(head)
        names = BETMMA_PROFILE_NAME_RE.findall(head)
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
    target = {_surname(main["a_name"]), _surname(main["b_name"])}
    for ev in future_events:
        cand = {_surname(ev["main_a"]), _surname(ev["main_b"])}
        if cand == target:
            return ev["event_id"]
    return None


# odds_snapshots.odds_decimal CHECK: > 1.0 and <= 1001.
MIN_DECIMAL_ODDS, MAX_DECIMAL_ODDS = 1.0, 1001.0


def valid_decimal_odds(value):
    """value as a float if it is a usable decimal price, else None."""
    try:
        odds = float(value)
    except (TypeError, ValueError):
        return None
    return odds if MIN_DECIMAL_ODDS < odds <= MAX_DECIMAL_ODDS else None


def betmma_fight_sections(soup):
    """Yield (container, first fighter text, second fighter text) for each
    fight section of a parsed BetMMA tips page: the <td> enclosing a
    ufc_betting_advice.php link that holds at least two fighter profile
    links. Each <td> is yielded once."""
    seen_ids = set()
    for a in soup.find_all("a", href=BETMMA_ADVICE_LINK_RE):
        container = a.find_parent("td")
        if not container or id(container) in seen_ids:
            continue
        seen_ids.add(id(container))

        fighter_links = container.select(BETMMA_FIGHTER_LINK_SEL)
        if len(fighter_links) < 2:
            continue
        yield (
            container,
            fighter_links[0].get_text(strip=True),
            fighter_links[1].get_text(strip=True),
        )


def iter_betmma_entries(html: str, fights: list):
    """Walk a BetMMA tips page and yield one dict per handicapper entry:
    {fight, picked_id, display, odds (float or None), units (str or None),
    positive_roi (bool)}, for fights found in `fights`.

    Each fight section is the <td> enclosing a ufc_betting_advice.php link.
    Inside it, '<em>Picking {Name} straight up</em>' labels are followed by
    handicapper links ('<img src=..positive_ROI..><a href="handle">Name</a>
    {units}u @{odds}').
    """
    soup = BeautifulSoup(html or "", "html.parser")
    for container, a_text, b_text in betmma_fight_sections(soup):
        fight = _find_fight_pair(fights, a_text, b_text)
        if not fight:
            continue

        for em in container.find_all("em"):
            m = BETMMA_PICK_RE.match(em.get_text(strip=True))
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
                m_odds = BETMMA_ODDS_RE.search(trailing)
                m_units = BETMMA_UNITS_RE.search(trailing)
                prev_img = hc.find_previous_sibling("img")
                roi_src = prev_img.get("src", "") if prev_img else ""
                yield {
                    "fight": fight,
                    "picked_id": picked_id,
                    "display": display,
                    "odds": valid_decimal_odds(m_odds.group(1)) if m_odds else None,
                    "units": m_units.group(1) if m_units else None,
                    "positive_roi": "positive_ROI" in roi_src,
                }


def betmma_rows_from_entries(entries) -> list:
    """Prediction row tuples for the positive-ROI handicappers (the others are
    dropped to cap noise). confidence is the implied probability 1/odds (0.5
    when no price is shown) and odds_decimal the quoted price."""
    rows = []
    for e in entries:
        if not e["positive_roi"]:
            continue
        confidence = round(1.0 / e["odds"], 4) if e["odds"] else 0.5
        units_txt = f" ({e['units']}u)" if e["units"] else ""
        rows.append(
            _row(e["fight"]["id"], f"BetMMA: {e['display']}", e["picked_id"], confidence,
                 f"BetMMA handicapper pick{units_txt}", e["odds"])
        )
    return rows


def betmma_side_prices(entries) -> dict:
    """{(fight_id, fighter_id): [prices]} from every handicapper entry with a
    usable price, positive ROI or not: the price is the market's, not the
    handicapper's skill, so all of them inform the consensus."""
    prices = {}
    for e in entries:
        if e["odds"]:
            prices.setdefault((e["fight"]["id"], e["picked_id"]), []).append(e["odds"])
    return prices


def parse_betmma_tips(html: str, fights: list) -> list:
    """BetMMA tips page -> prediction row tuples for the matching fights."""
    return betmma_rows_from_entries(iter_betmma_entries(html, fights))


def parse_betmma_page(html: str, fights: list):
    """BetMMA tips page -> (prediction rows, side prices); see
    betmma_rows_from_entries and betmma_side_prices."""
    entries = list(iter_betmma_entries(html, fights))
    return betmma_rows_from_entries(entries), betmma_side_prices(entries)


# ---------------------------------------------------------------------------
# MMA Junkie (pure parsers)
# ---------------------------------------------------------------------------

DDG_URL = "https://duckduckgo.com/html/"

JUNKIE_URL_RE = re.compile(
    r"https?://mmajunkie\.usatoday\.com/story/sports/ufc/\d{4}/\d{2}/\d{2}/"
    r"[^\"<>\s&]+predictions-picks[^\"<>\s&]*"
)
UDDG_RE = re.compile(r"[?&]uddg=([^&\"'<>\s]+)")
NAME_CHARS = r"A-Za-zÀ-ÿ.\-' "


def _url_date(u: str):
    m = re.search(r"/(\d{4})/(\d{2})/(\d{2})/", u)
    if not m:
        return None
    try:
        return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def junkie_article_urls(search_html: str) -> list:
    """All MMA Junkie picks article URLs on a DuckDuckGo results page, in order.

    DuckDuckGo's HTML results usually wrap each link as
    /l/?uddg=<percent-encoded target>; those are decoded so the pattern sees
    them. Duplicates are dropped.
    """
    html = search_html or ""
    decoded = " ".join(unquote(m) for m in UDDG_RE.findall(html))
    return list(dict.fromkeys(JUNKIE_URL_RE.findall(html + " " + decoded)))


def pick_junkie_article_url(search_html: str, event_date: str):
    """Pick the staff-picks article URL from DuckDuckGo HTML results.

    Prefers the article dated closest to the event, from 21 days before to
    1 day after it; falls back to the first match. Returns None if none.
    """
    full_urls = junkie_article_urls(search_html)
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


# Patterns the MMA Junkie parser uses (shared with doctor.py, which checks them
# live). A main-card header is 'A vs. B' followed within three lines by
# 'Records:'; the line skip is lazy so a header binds to the nearest 'Records:'.
JUNKIE_HEADER_RE = re.compile(
    rf"^([{NAME_CHARS}]+?)\s+vs\.?\s+([{NAME_CHARS}]+?)\s*\n(?:.*\n){{0,3}}?Records:",
    re.M,
)
JUNKIE_STAFF_SECTION_RE = re.compile(
    r"Individual staff member picks(?:,\s*main card)?\s*\n(.*?)(?:Preliminary card|$)",
    re.S | re.I,
)
JUNKIE_STAFF_ENTRY_RE = re.compile(
    rf"^([{NAME_CHARS}]+?)\s+(\d{{1,3}}-\d{{1,3}})\s*:\s*\n([^\n]+)",
    re.M,
)
JUNKIE_PRELIM_SECTION_RE = re.compile(
    r"Preliminary card picks(.*?)(?:\Z|For more on the card)", re.S | re.I
)
JUNKIE_PRELIM_ENTRY_RE = re.compile(
    rf"([{NAME_CHARS}]+?)\s+vs\.?\s+([{NAME_CHARS}]+?):\s*\n"
    rf"([{NAME_CHARS}]+?)\s+(\d+),\s*([{NAME_CHARS}]+?)\s+(\d+)"
)
JUNKIE_BODY_SELS = ("article", "main")


def junkie_search_query(event_name: str) -> str:
    """DuckDuckGo query used to find the MMA Junkie staff-picks article."""
    return f"site:mmajunkie.usatoday.com {event_name} predictions picks mma betting"


def junkie_article_text(html: str) -> str:
    """Visible text of the article body (<article>, else <main>, else the page)."""
    soup = BeautifulSoup(html or "", "html.parser")
    body = soup.select_one(JUNKIE_BODY_SELS[0]) or soup.select_one(JUNKIE_BODY_SELS[1]) or soup
    return body.get_text("\n", strip=True)


def _parse_article_main_card_order(text: str, fights: list) -> list:
    """Identify the article's main-card fight headers in order.

    Headers look like 'Khamzat Chimaev vs. Sean Strickland' followed within
    three lines by 'Records:'. The line skip is lazy so a header binds to the
    nearest 'Records:' and cannot swallow the next fight's header.
    """
    ordered = []
    for fm in JUNKIE_HEADER_RE.finditer(text):
        fight = _find_fight_pair(fights, fm.group(1).strip(), fm.group(2).strip())
        if fight and fight not in ordered:
            ordered.append(fight)
    return ordered


def parse_mmajunkie_article(html: str, fights: list) -> list:
    """MMA Junkie staff-picks article -> prediction row tuples."""
    text = junkie_article_text(html)
    rows = []

    # ---- main-card individual staff picks ----
    #   Individual staff member picks, main card
    #   Readers 49-23:
    #   FighterA, FighterB, FighterC, ...
    sec_match = JUNKIE_STAFF_SECTION_RE.search(text)
    main_card_fights = _parse_article_main_card_order(text, fights)
    if sec_match and main_card_fights:
        entries = JUNKIE_STAFF_ENTRY_RE.findall(sec_match.group(1))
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
    prelim_match = JUNKIE_PRELIM_SECTION_RE.search(text)
    if prelim_match:
        for fm in JUNKIE_PRELIM_ENTRY_RE.finditer(prelim_match.group(1)):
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
        """-> (prediction rows, side prices); see parse_betmma_page."""
        event_id = betmma_event_id_for(self.betmma_future_events(), fights)
        if not event_id:
            log.info("betmma: no event match for %r", event["name"])
            return [], {}
        log.info("betmma: event %r -> Event=%s", event["name"], event_id)
        rows, prices = parse_betmma_page(
            self.client.get_text(BETMMA_TIPS_URL.format(event_id=event_id)), fights
        )
        log.info("betmma: %d picks, %d priced sides for %r", len(rows), len(prices), event["name"])
        return rows, prices

    def mmajunkie_rows(self, event, fights):
        query = junkie_search_query(event["name"])
        search_html = self.client.get_text(
            DDG_URL, params={"q": query}, headers={"Accept": "text/html"}
        )
        url = pick_junkie_article_url(search_html, event["date"])
        if not url:
            log.info("junkie: no article found for %r", event["name"])
            return [], {}
        log.info("junkie: article -> %s", url)
        rows = parse_mmajunkie_article(self.client.get_text(url), fights)
        log.info("junkie: %d picks for %r", len(rows), event["name"])
        return rows, {}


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
            db.executemany(INSERT_PREDICTION, rows)


INSERT_PREDICTION = (
    "INSERT INTO predictions (fight_id, source_type, source_name, picked_fighter_id, "
    "confidence, reasoning, odds_decimal) VALUES (?, ?, ?, ?, ?, ?, ?)"
)

# BetMMA consensus moneyline snapshots (odds_snapshots).
CONSENSUS_SOURCE = "betmma"
CONSENSUS_BOOK = "BetMMA consensus"
# A new consensus price is stored only when it moved at least this much from
# the side's last BetMMA snapshot, so an unchanged page adds no rows.
CONSENSUS_MIN_CHANGE = 0.01


def consensus_price(prices):
    """Median of the handicapper prices for one side, rounded to 3 places
    (the median of two 2-place prices is exact at 3), or None."""
    usable = [p for p in prices if valid_decimal_odds(p)]
    if not usable:
        return None
    return valid_decimal_odds(round(statistics.median(usable), 3))


def record_consensus_odds(db, fights, side_prices):
    """Append one moneyline odds_snapshots row per priced fight side.

    side_prices maps (fight_id, fighter_id) to the handicapper prices for
    that side. Selection 'ml:<fighter_id>', label the fighter's name. A side
    whose last BetMMA snapshot is within CONSENSUS_MIN_CHANGE of the new
    median is skipped. Returns (inserted, unchanged).
    """
    names = {}
    for f in fights:
        names[(f["id"], f["a_id"])] = f["a_name"]
        names[(f["id"], f["b_id"])] = f["b_name"]
    inserted = unchanged = 0
    for (fight_id, fighter_id), prices in sorted(side_prices.items()):
        label = names.get((fight_id, fighter_id))
        price = consensus_price(prices)
        if label is None or price is None:
            continue
        selection = moneyline_selection(fighter_id)
        last = db.execute(
            "SELECT odds_decimal FROM odds_snapshots WHERE fight_id = ? AND selection = ? "
            "AND market = 'moneyline' AND source = ? ORDER BY captured_at DESC, id DESC LIMIT 1",
            (fight_id, selection, CONSENSUS_SOURCE),
        ).fetchone()
        # The epsilon keeps a move of exactly 0.01 (1.80 -> 1.81) from being
        # read as 0.00999... and skipped.
        if last is not None and abs(last[0] - price) < CONSENSUS_MIN_CHANGE - 1e-9:
            unchanged += 1
            continue
        db.execute(
            "INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label, "
            "odds_decimal, source, book) VALUES (?, 'moneyline', ?, ?, ?, ?, ?, ?)",
            (fight_id, selection, fighter_id, label, price, CONSENSUS_SOURCE, CONSENSUS_BOOK),
        )
        inserted += 1
    return inserted, unchanged


def scrape_critics(db=None, client=None):
    stats = RunStats("critics")
    sources = CriticSources(client or HttpClient())
    own_db = db is None
    db = db or get_db()
    source_ok = source_failed = 0
    odds_inserted = odds_unchanged = 0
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

            rows_by_source, side_prices, reached = {}, {}, 0
            for label, fetch in (("betmma", sources.betmma_rows), ("junkie", sources.mmajunkie_rows)):
                try:
                    rows, prices = fetch(event, fights)
                    rows = dedupe_rows(rows)
                    reached += 1
                except FetchError as e:
                    log.warning("%s: fetch failed: %s; keeping its existing picks", label, e)
                    continue
                except Exception:
                    log.exception("%s: unexpected error; keeping its existing picks", label)
                    continue
                side_prices.update(prices)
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
            if not rows_by_source and not side_prices:
                stats.record("unchanged")
                continue

            try:
                with atomic(db):
                    replace_critic_rows(db, [f["id"] for f in fights], rows_by_source)
                    new_odds, same_odds = record_consensus_odds(db, fights, side_prices)
            except Exception:
                log.exception("failed to save critic picks for %r", event["name"])
                stats.record("failed")
                continue
            odds_inserted += new_odds
            odds_unchanged += same_odds
            n_rows = sum(len(r) for r in rows_by_source.values())
            stats.inserted += n_rows
            stats.record("updated" if n_rows or new_odds else "unchanged")
            log.info("inserted %d critic rows (%s), %d consensus odds snapshots (%d unchanged)",
                     n_rows, ", ".join(sorted(rows_by_source)) or "none", new_odds, same_odds)
    finally:
        if own_db:
            db.close()
    stats.notes.append(f"critic sources: reached={source_ok} failed={source_failed}")
    stats.notes.append(
        f"betmma consensus odds: inserted={odds_inserted} unchanged={odds_unchanged}"
    )
    return stats


def main():
    setup_logging()
    return scrape_critics().finish(log)


if __name__ == "__main__":
    sys.exit(main())
