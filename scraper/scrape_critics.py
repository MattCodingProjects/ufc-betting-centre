"""Scrape critic predictions from BetMMA and MMA Junkie.

Tapology is intentionally skipped: their public consensus picks are not
visible until after the event closes for community voting, so they have
no value for predicting upcoming fights.
"""
import sys
import io
import re
import time
from urllib.parse import quote_plus

import requests
from bs4 import BeautifulSoup

from config import DB_PATH, SCRAPE_DELAY
from scrape_events import get_db


sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8")


HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}


# ---------------------------------------------------------------------------
# Fighter matching
# ---------------------------------------------------------------------------

def _last_name(full_name: str) -> str:
    return full_name.strip().split()[-1].lower() if full_name.strip() else ""


def match_fighter(picked: str, fight: dict):
    """Return (fighter_id, fighter_name) for the side of `fight` whose name
    matches `picked` best. Returns (None, None) if no confident match.

    `fight` is a dict with keys a_id, a_name, b_id, b_name.
    """
    p = picked.strip().lower()
    if not p:
        return None, None
    a, b = fight["a_name"].lower(), fight["b_name"].lower()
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


# ---------------------------------------------------------------------------
# BetMMA
# ---------------------------------------------------------------------------

BETMMA_FUTURE_URL = "https://www.betmma.tips/all_future_ufc_events.php"
BETMMA_TIPS_URL = "https://www.betmma.tips/free_ufc_betting_tips.php?Event={event_id}"


_BETMMA_FUTURE_CACHE = None


def _betmma_future_events():
    """Return list of {event_id, main_a, main_b, date_str, title} from BetMMA's
    all-future-events page. Cached per process."""
    global _BETMMA_FUTURE_CACHE
    if _BETMMA_FUTURE_CACHE is not None:
        return _BETMMA_FUTURE_CACHE

    try:
        r = requests.get(BETMMA_FUTURE_URL, headers=HEADERS, timeout=15)
        r.raise_for_status()
    except requests.RequestException as e:
        print(f"  betmma: future events fetch failed: {e}")
        _BETMMA_FUTURE_CACHE = []
        return _BETMMA_FUTURE_CACHE

    out = []
    parts = re.split(r"<h3>", r.text)
    for p in parts[1:]:
        head = p[:6000]
        m_title = re.match(r"\s*([^<]+)", head)
        m_id = re.search(r"free_ufc_betting_tips\.php\?Event=(\d+)", head)
        m_date = re.search(r"takes place[^<]+?on\s+(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+\d{4})", head)
        names = re.findall(r"fighter_profile\.php\?FID=\d+&Name=([A-Za-z_\-]+)", head)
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
    _BETMMA_FUTURE_CACHE = out
    return out


def _betmma_event_id_for(event: dict, fights: list):
    """Match our event to a BetMMA Event_ID using the main-event surname pair."""
    main = _main_event_fight(fights)
    if not main:
        return None
    target = {_last_name(main["a_name"]), _last_name(main["b_name"])}
    for ev in _betmma_future_events():
        cand = {_last_name(ev["main_a"]), _last_name(ev["main_b"])}
        if cand == target:
            return ev["event_id"]
    return None


def _main_event_fight(fights: list):
    if not fights:
        return None
    return max(fights, key=lambda f: f.get("bout_order") or 0)


def _normalize_event_name(s: str) -> str:
    s = s.lower()
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return " ".join(s.split())


def _events_match(a: str, b: str) -> bool:
    """Loose match: if one side is e.g. 'UFC 328' check the other contains it."""
    na, nb = _normalize_event_name(a), _normalize_event_name(b)
    if na == nb:
        return True
    # extract number for numbered events
    m_a = re.search(r"\bufc\s+(\d{2,4})\b", na)
    m_b = re.search(r"\bufc\s+(\d{2,4})\b", nb)
    if m_a and m_b and m_a.group(1) == m_b.group(1):
        return True
    # fight night by main-event surname
    if "fight night" in na and "fight night" in nb:
        # last token after "vs" usually
        def tail(x):
            return x.split(" vs ")[-1].strip() if " vs " in x else x
        return tail(na) == tail(nb)
    return False


def scrape_betmma_event(event: dict, fights: list) -> list:
    """Return list of prediction tuples for the given event's fights."""
    event_id = _betmma_event_id_for(event, fights)
    if not event_id:
        print(f"  betmma: no event match for '{event['name']}'")
        return []

    print(f"  betmma: event '{event['name']}' -> Event={event_id}")
    try:
        r = requests.get(
            BETMMA_TIPS_URL.format(event_id=event_id), headers=HEADERS, timeout=20
        )
        r.raise_for_status()
    except requests.RequestException as e:
        print(f"  betmma: tips page fetch failed: {e}")
        return []

    soup = BeautifulSoup(r.text, "html.parser")

    # Each fight section is anchored by a link to ufc_betting_advice.php?...&Fight=NNNN
    # The picks for each side appear inside <em>Picking {Name} straight up</em> blocks.
    # We walk the document looking for those <em> labels and pair them with the
    # nearest fighter pair above them.
    rows = []
    fight_blocks = soup.find_all("a", href=re.compile(r"ufc_betting_advice\.php"))
    seen_ids = set()
    for a in fight_blocks:
        # The fight container is the enclosing <td> a few levels up.
        container = a.find_parent("td")
        if not container or id(container) in seen_ids:
            continue
        seen_ids.add(id(container))

        # Extract the two fighter names via fighter_profile.php links
        fighter_links = container.select("a[href*='fighter_profile.php']")
        if len(fighter_links) < 2:
            continue
        a_name = fighter_links[0].get_text(strip=True)
        b_name = fighter_links[1].get_text(strip=True)

        # Match this pair to a fight in our DB
        fight = _find_fight_pair(fights, a_name, b_name)
        if not fight:
            continue

        # Each <em>Picking X straight up</em> followed by handicapper rows
        for em in container.find_all("em"):
            label = em.get_text(strip=True)
            m = re.match(r"Picking\s+(.+?)\s+straight up", label, re.I)
            if not m:
                continue
            picked_name = m.group(1)
            picked_id, _ = match_fighter(picked_name, fight)
            if not picked_id:
                continue

            # Walk siblings of <em> until next <em> or end of <td>
            node = em.parent  # likely <td>
            # gather text inside same parent after the <em>
            section_html = str(node)
            # split section after this label to avoid pulling next side
            try:
                tail = section_html.split(str(em), 1)[1]
            except IndexError:
                continue
            # stop at next <em>
            tail = tail.split("<em>")[0]
            tail_soup = BeautifulSoup(tail, "html.parser")

            for hc in tail_soup.find_all("a"):
                handle = hc.get("href", "")
                # handicapper links don't contain '.php' typically
                if not handle or ".php" in handle or handle.startswith("http"):
                    continue
                display = hc.get_text(strip=True)
                if not display:
                    continue
                # The text node after this <a> contains: " {units}u @{odds}"
                trailing = (hc.next_sibling or "")
                if not isinstance(trailing, str):
                    trailing = str(trailing)
                m_odds = re.search(r"@\s*([0-9]+\.[0-9]+)", trailing)
                m_units = re.search(r"([0-9]+(?:\.[0-9]+)?)\s*u", trailing)
                # ROI hint: look at preceding <img>
                prev_img = hc.find_previous_sibling("img")
                roi_src = prev_img.get("src", "") if prev_img else ""
                positive = "positive_ROI" in roi_src

                # Confidence from decimal odds: implied prob = 1/odds
                if m_odds:
                    try:
                        confidence = round(1.0 / float(m_odds.group(1)), 4)
                    except ValueError:
                        confidence = 0.5
                else:
                    confidence = 0.5

                # Cap noise: only keep handicappers with positive ROI
                if not positive:
                    continue

                units_txt = f" ({m_units.group(1)}u)" if m_units else ""
                source_name = f"BetMMA: {display}"
                reasoning = f"BetMMA handicapper pick{units_txt}"
                rows.append(
                    (
                        fight["id"],
                        "critic",
                        source_name,
                        picked_id,
                        confidence,
                        reasoning,
                    )
                )

    print(f"  betmma: {len(rows)} picks for '{event['name']}'")
    return rows


def _find_fight_pair(fights: list, a_name: str, b_name: str):
    a_l, b_l = _last_name(a_name), _last_name(b_name)
    for f in fights:
        fa, fb = _last_name(f["a_name"]), _last_name(f["b_name"])
        if {a_l, b_l} == {fa, fb}:
            return f
    return None


# ---------------------------------------------------------------------------
# MMA Junkie
# ---------------------------------------------------------------------------

DDG_URL = "https://duckduckgo.com/html/"


def _mmajunkie_article_url(event_name: str, event_date: str):
    """Find the staff-picks article URL via DuckDuckGo HTML search.

    event_date is YYYY-MM-DD; we filter to articles within ~14 days before the event.
    """
    query = f"site:mmajunkie.usatoday.com {event_name} predictions picks mma betting"
    try:
        r = requests.get(
            DDG_URL,
            params={"q": query},
            headers={**HEADERS, "Accept": "text/html"},
            timeout=20,
        )
        r.raise_for_status()
    except requests.RequestException as e:
        print(f"  junkie: ddg search failed: {e}")
        return None

    candidates = re.findall(
        r"https?://mmajunkie\.usatoday\.com/story/sports/ufc/(\d{4})/(\d{2})/(\d{2})/[^\"<>\s&]+predictions-picks[^\"<>\s&]*",
        r.text,
    )
    # We get the date prefix tuple plus a separate findall for full URLs
    full_urls = re.findall(
        r"https?://mmajunkie\.usatoday\.com/story/sports/ufc/\d{4}/\d{2}/\d{2}/[^\"<>\s&]+predictions-picks[^\"<>\s&]*",
        r.text,
    )

    if not full_urls:
        return None

    # Prefer the URL whose date is closest to (and not after) event_date.
    from datetime import datetime, timedelta
    try:
        event_dt = datetime.strptime(event_date, "%Y-%m-%d")
    except ValueError:
        event_dt = None

    def url_date(u: str):
        m = re.search(r"/(\d{4})/(\d{2})/(\d{2})/", u)
        if not m:
            return None
        try:
            return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None

    if event_dt:
        scored = []
        for u in full_urls:
            d = url_date(u)
            if not d:
                continue
            delta = (event_dt - d).days
            # accept articles up to 14 days before, 1 day after the event
            if -1 <= delta <= 21:
                scored.append((abs(delta), u))
        if scored:
            scored.sort()
            return scored[0][1]

    return full_urls[0]


def scrape_mmajunkie_event(event: dict, fights: list) -> list:
    url = _mmajunkie_article_url(event["name"], event["date"])
    if not url:
        print(f"  junkie: no article found for '{event['name']}'")
        return []

    print(f"  junkie: article -> {url}")
    try:
        r = requests.get(url, headers=HEADERS, timeout=25)
        r.raise_for_status()
    except requests.RequestException as e:
        print(f"  junkie: article fetch failed: {e}")
        return []

    soup = BeautifulSoup(r.text, "html.parser")
    body = soup.select_one("article") or soup.select_one("main") or soup
    text = body.get_text("\n", strip=True)

    rows = []

    # ---- main-card individual staff picks ----
    # The block looks like:
    #   Individual staff member picks, main card
    #   Reader 49-23:\nFighterA, FighterB, FighterC, ...
    #   Mike Bohn 47-25:\n...
    sec_match = re.search(
        r"Individual staff member picks(?:,\s*main card)?\s*\n(.*?)(?:Preliminary card|$)",
        text,
        re.S | re.I,
    )

    # Determine main-card fight order by parsing the article body before the section.
    # Each fight has a header "FighterA vs. FighterB" preceded/followed by Records:.
    main_card_fights = _parse_article_main_card_order(text, fights)

    if sec_match and main_card_fights:
        block = sec_match.group(1)
        # Each line: "{Name} {W-L}:\n{pick1, pick2, pick3, ...}"
        entries = re.findall(
            r"^([A-Za-zÀ-ÿ.\-' ]+?)\s+(\d{1,3}-\d{1,3})\s*:\s*\n([^\n]+)",
            block,
            re.M,
        )
        for staff, _record, picks_csv in entries:
            staff = staff.strip()
            picks = [p.strip() for p in picks_csv.split(",") if p.strip()]
            for i, pick in enumerate(picks):
                if i >= len(main_card_fights):
                    break
                fight = main_card_fights[i]
                picked_id, _ = match_fighter(pick, fight)
                if not picked_id:
                    continue
                source_name = (
                    "MMA Junkie Readers"
                    if staff.lower() == "readers"
                    else f"Junkie: {staff}"
                )
                rows.append(
                    (
                        fight["id"],
                        "critic",
                        source_name,
                        picked_id,
                        0.5,  # no confidence available
                        "MMA Junkie staff pick",
                    )
                )

    # ---- prelim aggregate picks (no individual staff) ----
    # "Preliminary card picks" section has lines like "FighterA vs FighterB:\nFighterA 7, FighterB 3"
    prelim_match = re.search(
        r"Preliminary card picks(.*?)(?:\Z|For more on the card)",
        text,
        re.S | re.I,
    )
    if prelim_match:
        prelim_block = prelim_match.group(1)
        for fm in re.finditer(
            r"([A-Za-zÀ-ÿ.\-' ]+?)\s+vs\.?\s+([A-Za-zÀ-ÿ.\-' ]+?):\s*\n([A-Za-zÀ-ÿ.\-' ]+?)\s+(\d+),\s*([A-Za-zÀ-ÿ.\-' ]+?)\s+(\d+)",
            prelim_block,
        ):
            a_name, b_name, w_name, w_count, l_name, l_count = fm.groups()
            fight = _find_fight_pair(fights, a_name, b_name)
            if not fight:
                continue
            try:
                w_n, l_n = int(w_count), int(l_count)
            except ValueError:
                continue
            total = w_n + l_n
            if total <= 0:
                continue
            picked_id, _ = match_fighter(w_name, fight)
            if not picked_id:
                continue
            confidence = round(w_n / total, 3)
            rows.append(
                (
                    fight["id"],
                    "critic",
                    "MMA Junkie Staff Consensus",
                    picked_id,
                    confidence,
                    f"MMA Junkie prelim consensus ({w_n}-{l_n})",
                )
            )

    print(f"  junkie: {len(rows)} picks for '{event['name']}'")
    return rows


def _parse_article_main_card_order(text: str, fights: list) -> list:
    """Identify the article's main-card fight headers in order.

    Headers look like 'Khamzat Chimaev vs. Sean Strickland' followed by 'Records:'.
    """
    ordered = []
    # Each header is on its own line, followed within ~3 lines by 'Records:'
    for fm in re.finditer(
        r"^([A-Za-zÀ-ÿ.\-' ]+?)\s+vs\.?\s+([A-Za-zÀ-ÿ.\-' ]+?)\s*\n(?:.*\n){0,3}Records:",
        text,
        re.M,
    ):
        a_name, b_name = fm.group(1).strip(), fm.group(2).strip()
        fight = _find_fight_pair(fights, a_name, b_name)
        if fight and fight not in ordered:
            ordered.append(fight)
    return ordered


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def scrape_critics():
    print("Scraping critic predictions (BetMMA + MMA Junkie)...")
    db = get_db()
    events = db.execute(
        "SELECT id, name, date FROM events "
        "WHERE date >= date('now','-1 day') AND date <= date('now','+45 days') "
        "ORDER BY date ASC"
    ).fetchall()
    print(f"  {len(events)} upcoming events to process")

    for ev in events:
        event = {"id": ev["id"], "name": ev["name"], "date": ev["date"]}
        print(f"\n  --- {event['name']} ({event['date']}) ---")

        fight_rows = db.execute(
            """
            SELECT f.id, fa.id AS a_id, fa.name AS a_name,
                   fb.id AS b_id, fb.name AS b_name, f.bout_order
              FROM fights f
              JOIN fighters fa ON f.fighter_a_id = fa.id
              JOIN fighters fb ON f.fighter_b_id = fb.id
             WHERE f.event_id = ?
             ORDER BY f.bout_order DESC
            """,
            (event["id"],),
        ).fetchall()
        fights = [
            {
                "id": r["id"],
                "a_id": r["a_id"],
                "a_name": r["a_name"],
                "b_id": r["b_id"],
                "b_name": r["b_name"],
                "bout_order": r["bout_order"],
            }
            for r in fight_rows
        ]
        if not fights:
            print("  no fights in DB; skipping")
            continue

        # Clear prior critic predictions for this event's fights
        fight_ids = [f["id"] for f in fights]
        placeholders = ",".join("?" * len(fight_ids))
        db.execute(
            f"DELETE FROM predictions WHERE source_type='critic' "
            f"AND fight_id IN ({placeholders})",
            fight_ids,
        )
        db.commit()

        rows = []
        try:
            rows.extend(scrape_betmma_event(event, fights))
        except Exception as e:
            print(f"  betmma: error: {e}")
        time.sleep(SCRAPE_DELAY)
        try:
            rows.extend(scrape_mmajunkie_event(event, fights))
        except Exception as e:
            print(f"  junkie: error: {e}")
        time.sleep(SCRAPE_DELAY)

        if not rows:
            continue

        db.executemany(
            "INSERT INTO predictions "
            "(fight_id, source_type, source_name, picked_fighter_id, confidence, reasoning) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            rows,
        )
        db.commit()
        print(f"  inserted {len(rows)} critic rows")

    print("\nDone scraping critic predictions.")


if __name__ == "__main__":
    scrape_critics()
