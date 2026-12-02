"""Verify and diagnose the scrapers against the live sites.

The parsers were written and tested against synthetic fixtures only. This
tool checks them against the real pages in a few minutes:

  python scraper/doctor.py check [--json]
      Fetch one page per source (at most MAX_REQUESTS requests, SCRAPE_DELAY
      apart, short timeouts, no retries) and run the scrapers' own selectors
      and parsers on it. Reports, per selector, the match count, a sample
      value and PASS / WARN / FAIL. Exit code 1 when anything FAILs.

  python scraper/doctor.py dry-run [--db PATH] [--json] [--keep]
      Copy the database (sqlite3 backup API; an empty schema database when it
      is missing), run every scraper end to end against the copy
      (UFC_DB_PATH pointed at it, UFC_RECORD_RUNS=0) and print the rows each
      one inserted, updated and deleted per table. The real database is only
      read.

  python scraper/doctor.py capture [--out scraper/tests/fixtures/live]
      Fetch the same pages as `check` and save trimmed copies (scripts,
      styles and comments removed, only the containers the selectors use
      kept, size capped) with a header naming the URL and capture date, ready
      to commit as real fixtures. tests/test_live_fixtures.py runs the
      `check` expectations over them.

`check` and `capture` accept --event-url, --past-event-url and --athlete to
point a check at a specific page when the listing itself is broken.
"""

import argparse
import hashlib
import json
import logging
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.parse import unquote, urlencode

SCRAPER_DIR = Path(__file__).resolve().parent
if str(SCRAPER_DIR) not in sys.path:
    sys.path.insert(0, str(SCRAPER_DIR))

from bs4 import BeautifulSoup, Comment  # noqa: E402

import config  # noqa: E402
import scrape_critics as sc  # noqa: E402
import scrape_events as se  # noqa: E402
import scrape_fighters as sf  # noqa: E402
import scrape_social as ss  # noqa: E402
from common import get_db  # noqa: E402
from http_client import DeadlineExceeded, FetchError, HttpClient  # noqa: E402

log = logging.getLogger("scraper.doctor")

PASS, WARN, FAIL, SKIP = "PASS", "WARN", "FAIL", "SKIP"
_SEVERITY = {SKIP: 0, PASS: 1, WARN: 2, FAIL: 3}

# Politeness and speed limits for `check` / `capture`.
MAX_REQUESTS = 10
CHECK_TIMEOUT = (5.0, 15.0)  # (connect, read) seconds
CHECK_RETRIES = 0
CHECK_DEADLINE = 180.0
MIN_CARD_FIGHTS = 5

# Sources in report order: key -> (title, capture file name).
SOURCES = {
    "ufc_events": ("ufc.com events listing", "ufc_events_listing.html"),
    "ufc_card": ("ufc.com event card (next event)", "ufc_event_card.html"),
    "ufc_results": ("ufc.com results (recent past card)", "ufc_event_card_results.html"),
    "ufc_athlete": ("ufc.com athlete page", "ufc_athlete.html"),
    "betmma_future": ("betmma.tips future events", "betmma_future_events.html"),
    "betmma_tips": ("betmma.tips handicapper tips", "betmma_tips.html"),
    "ddg": ("duckduckgo search for the MMA Junkie picks", "ddg_results.html"),
    "ddg_past": ("duckduckgo search (recent past event)", "ddg_results_past.html"),
    "junkie": ("mmajunkie staff picks article", "mmajunkie_article.html"),
    "reddit": ("reddit search JSON (r/MMA)", "reddit_search.json"),
}
FILE_KEYS = {fname: key for key, (_title, fname) in SOURCES.items()}


# ---------------------------------------------------------------------------
# Report model
# ---------------------------------------------------------------------------


@dataclass
class Check:
    name: str
    status: str
    count: int = None
    sample: str = ""
    selector: str = ""
    note: str = ""

    def to_dict(self):
        return {k: getattr(self, k) for k in ("name", "status", "count", "sample", "selector", "note")}


@dataclass
class Source:
    key: str
    url: str = ""
    fetch: str = "not run"  # ok | network | http | skipped
    http_status: int = None
    error: str = ""
    size: int = 0
    elapsed: float = 0.0
    checks: list = field(default_factory=list)
    body: str = None  # raw page, kept for capture; never serialised

    @property
    def title(self):
        return SOURCES[self.key][0]

    @property
    def status(self):
        if not self.checks:
            return SKIP
        return max((c.status for c in self.checks), key=_SEVERITY.__getitem__)

    def to_dict(self):
        return {
            "key": self.key, "title": self.title, "status": self.status, "url": self.url,
            "fetch": self.fetch, "http_status": self.http_status, "error": self.error,
            "bytes": self.size, "seconds": round(self.elapsed, 2),
            "checks": [c.to_dict() for c in self.checks],
        }


def _short(text, limit=70):
    text = " ".join(str(text or "").split())
    return text if len(text) <= limit else text[: limit - 3] + "..."


def _at_least(n, minimum=1):
    return PASS if n >= minimum else FAIL


def _warn_unless(n, minimum=1):
    return PASS if n >= minimum else WARN


# ---------------------------------------------------------------------------
# Evaluators: page body -> (checks, info). Pure: no network, no database.
# They call the scrapers' own selectors and parsers.
# ---------------------------------------------------------------------------


def eval_events_listing(html, today=None):
    today = (today or date.today()).isoformat()
    soup = BeautifulSoup(html or "", "html.parser")
    cards = soup.select(se.LISTING_CARD_SEL)
    headlines = [h for h in soup.select(se.LISTING_HEADLINE_SEL) if h.get_text(strip=True)]
    stamps = soup.select(se.LISTING_TIMESTAMP_SEL)
    events = se.parse_event_listing(html or "")
    dated = [e for e in events if e["date"]]
    located = [e for e in events if e["location"]]
    upcoming = sorted((e for e in dated if e["date"] >= today), key=lambda e: e["date"])
    past = sorted((e for e in dated if e["date"] < today), key=lambda e: e["date"], reverse=True)
    first = dated[0] if dated else (events[0] if events else None)
    checks = [
        Check("event cards", _at_least(len(cards)), len(cards), selector=se.LISTING_CARD_SEL),
        Check("headline links", _at_least(len(headlines)), len(headlines),
              _short(headlines[0].get_text(strip=True)) if headlines else "",
              se.LISTING_HEADLINE_SEL),
        Check("timestamps", _at_least(len(stamps)), len(stamps),
              stamps[0].get(se.LISTING_TIMESTAMP_ATTR, "") if stamps else "",
              se.LISTING_TIMESTAMP_SEL),
        Check("events with name and date", _at_least(len(dated)), len(dated),
              f"{first['name']} | {first['date'] or 'no date'}" if first else "",
              "parse_event_listing"),
        Check("events with a location", _warn_unless(len(located)), len(located),
              _short(located[0]["location"]) if located else "", se.LISTING_LOCATION_SEL),
        Check("upcoming events", _warn_unless(len(upcoming)), len(upcoming),
              f"{upcoming[0]['name']} | {upcoming[0]['date']}" if upcoming else "",
              note="" if upcoming else "no event dated today or later"),
    ]
    return checks, {"events": events, "upcoming": upcoming, "past": past}


def _fight_label(f):
    return f"{f['name_a']} vs {f['name_b']}"


def eval_event_card(html):
    soup = BeautifulSoup(html or "", "html.parser")
    blocks = soup.select(se.FIGHT_SEL)
    names = soup.select(se.FIGHT_NAME_SEL)
    fights = se.parse_event_fights(html or "")
    classed = [f for f in fights if f["weight_class"]]
    cornered = [b for b in blocks
                if b.select_one(se.FIGHT_BLUE_SEL) and b.select_one(se.FIGHT_RED_SEL)]
    n = len(fights)
    if n >= MIN_CARD_FIGHTS:
        status, note = PASS, ""
    elif n:
        status, note = WARN, f"fewer than {MIN_CARD_FIGHTS} fights: a partial or early card?"
    else:
        status, note = FAIL, ""
    checks = [
        Check("fight blocks", _at_least(len(blocks)), len(blocks), selector=se.FIGHT_SEL),
        Check("corner names", _at_least(len(names)), len(names),
              _short(names[0].get_text(strip=True)) if names else "", se.FIGHT_NAME_SEL),
        Check("fights with two names", status, n, _fight_label(fights[0]) if fights else "",
              "parse_event_fights", note),
        Check("weight classes", _warn_unless(len(classed)), len(classed),
              classed[0]["weight_class"] if classed else "", se.FIGHT_CLASS_SEL),
        Check("blue and red corners", _warn_unless(len(cornered)), len(cornered),
              selector=f"{se.FIGHT_BLUE_SEL} / {se.FIGHT_RED_SEL}",
              note="" if cornered else "winner detection needs both corner bodies"),
    ]
    return checks, {"fights": fights}


def eval_results_card(html):
    soup = BeautifulSoup(html or "", "html.parser")
    fights = se.parse_event_fights(html or "")
    winners = [f for f in fights if f["winner"]]
    method_els = soup.select(se.FIGHT_RESULT_SEL.format(kind="method"))
    methods = [f for f in fights if f["result_method"]]
    unknown = [f for f in fights if not f["result_method"] and f["result_detail"]]
    rounds = [f for f in fights if f["result_round"] is not None]
    times = [f for f in fights if f["result_time"]]
    no_winner = soup.select(f"{se.FIGHT_DRAW_SEL}, {se.FIGHT_NC_SEL}")
    first_win = winners[0] if winners else None
    first_method = methods[0] if methods else None
    checks = [
        Check("fights with two names", _at_least(len(fights)), len(fights),
              _fight_label(fights[0]) if fights else "", "parse_event_fights"),
        Check("winners", _at_least(len(winners)), len(winners),
              (first_win["name_a"] if first_win["winner"] == "a" else first_win["name_b"])
              if first_win else "", se.FIGHT_WIN_SEL,
              "" if winners else "no win marker inside a blue/red corner body"),
        Check("method texts", _at_least(len(method_els)), len(method_els),
              _short(method_els[0].get_text(" ", strip=True)) if method_els else "",
              se.FIGHT_RESULT_SEL.format(kind="method")),
        Check("normalised methods", _at_least(len(methods)), len(methods),
              f"{first_method['result_method']} ({first_method['result_detail'] or '-'})"
              if first_method else "", "normalize_method"),
        Check("unrecognised methods", WARN if unknown else PASS, len(unknown),
              _short(unknown[0]["result_detail"]) if unknown else "", "normalize_method",
              "stored as detail only" if unknown else ""),
        Check("rounds", _warn_unless(len(rounds)), len(rounds),
              str(rounds[0]["result_round"]) if rounds else "",
              se.FIGHT_RESULT_SEL.format(kind="round")),
        Check("times", _warn_unless(len(times)), len(times),
              times[0]["result_time"] if times else "", se.FIGHT_RESULT_SEL.format(kind="time")),
        Check("draw / no contest markers", PASS, len(no_winner),
              selector=f"{se.FIGHT_DRAW_SEL}, {se.FIGHT_NC_SEL}", note="0 is normal"),
    ]
    return checks, {"fights": fights}


def eval_athlete(html):
    soup = BeautifulSoup(html or "", "html.parser")
    updates = sf.parse_fighter_page(html or "")
    record_el = soup.select_one(sf.RECORD_SEL)
    has_record = "record_wins" in updates
    bio = {k: updates[k] for k in ("height", "reach", "stance") if k in updates}
    rates = {k: updates[k] for k in ("sig_strikes_per_min", "strikes_absorbed_per_min",
                                     "takedown_avg", "submission_avg", "takedown_defense")
             if k in updates}
    accuracy = {k: updates[k] for k in ("striking_accuracy", "takedown_accuracy") if k in updates}

    def kv(d):
        return _short(", ".join(f"{k}={v}" for k, v in d.items()))

    checks = [
        Check("record", PASS if has_record else FAIL, 1 if has_record else 0,
              "{record_wins}-{record_losses}-{record_draws}".format(**updates) if has_record
              else _short(record_el.get_text(strip=True)) if record_el else "",
              f"{sf.RECORD_SEL} + RECORD_RE",
              "" if has_record else ("element found but no W-L-D in it" if record_el
                                     else "element not found")),
        Check("bio fields", _warn_unless(len(bio)), len(soup.select(sf.BIO_FIELD_SEL)),
              kv(bio), sf.BIO_FIELD_SEL),
        Check("stat groups", _warn_unless(len(rates)), len(soup.select(sf.STAT_GROUP_SEL)),
              kv(rates), sf.STAT_GROUP_SEL),
        Check("accuracy circles", _warn_unless(len(accuracy)), len(soup.select(sf.ACCURACY_SEL)),
              kv(accuracy), sf.ACCURACY_SEL),
        Check("photo", _warn_unless(int("photo_url" in updates)), int("photo_url" in updates),
              _short(updates.get("photo_url", "")), sf.PHOTO_SEL),
    ]
    return checks, {"updates": updates}


def critic_fights(fights):
    """Parsed UFC.com fights -> the fight dicts scrape_critics matches against."""
    return [
        {"id": i + 1, "a_id": 2 * i + 1, "a_name": f["name_a"],
         "b_id": 2 * i + 2, "b_name": f["name_b"], "bout_order": f["bout_order"]}
        for i, f in enumerate(fights)
    ]


def eval_betmma_future(html, card_fights=None):
    sections = len(sc.BETMMA_SECTION_SPLIT_RE.split(html or "")) - 1
    events = sc.parse_betmma_future_events(html or "")
    dated = [e for e in events if e["date_str"]]
    first = events[0] if events else None
    checks = [
        Check("<h3> sections", _at_least(sections), sections, selector="BETMMA_SECTION_SPLIT_RE"),
        Check("events (tips link, 2 fighters)", _at_least(len(events)), len(events),
              f"Event={first['event_id']} {first['main_a']} vs {first['main_b']}" if first else "",
              "parse_betmma_future_events"),
        Check("event dates", _warn_unless(len(dated)), len(dated),
              dated[0]["date_str"] if dated else "", "BETMMA_DATE_RE"),
    ]
    event_id = None
    if card_fights:
        event_id = sc.betmma_event_id_for(events, critic_fights(card_fights))
        main = max(card_fights, key=lambda f: f["bout_order"])
        checks.append(Check(
            "next UFC.com main event found", PASS if event_id else WARN, int(bool(event_id)),
            f"Event={event_id}" if event_id else "", "betmma_event_id_for",
            "" if event_id else f"{_fight_label(main)} not listed; checking the first event instead",
        ))
    if not event_id and first:
        event_id = first["event_id"]
    return checks, {"events": events, "event_id": event_id}


def eval_betmma_tips(html):
    soup = BeautifulSoup(html or "", "html.parser")
    sections = list(sc.betmma_fight_sections(soup))
    # Fights are taken from the page itself, so every section can match.
    fights = [
        {"id": i + 1, "a_id": 2 * i + 1, "a_name": a, "b_id": 2 * i + 2, "b_name": b,
         "bout_order": len(sections) - i}
        for i, (_c, a, b) in enumerate(sections)
    ]
    names = {f["a_id"]: f["a_name"] for f in fights} | {f["b_id"]: f["b_name"] for f in fights}
    labels = [em for c, _a, _b in sections for em in c.find_all("em")
              if sc.BETMMA_PICK_RE.match(em.get_text(strip=True))]
    entries = list(sc.iter_betmma_entries(html or "", fights))
    priced = [e for e in entries if e["odds"]]
    positive = [e for e in entries if e["positive_roi"]]

    def describe(e):
        units = f"{e['units']}u, " if e["units"] else ""
        roi = "+ROI" if e["positive_roi"] else "-ROI"
        return _short(f"{e['display']}: {names.get(e['picked_id'], '?')} @{e['odds']} ({units}{roi})")

    checks = [
        Check("fight sections", _at_least(len(sections)), len(sections),
              f"{sections[0][1]} vs {sections[0][2]}" if sections else "",
              f"td with ufc_betting_advice.php + {sc.BETMMA_FIGHTER_LINK_SEL}"),
        Check("'Picking X straight up' labels", _at_least(len(labels)), len(labels),
              _short(labels[0].get_text(strip=True)) if labels else "", "BETMMA_PICK_RE"),
        Check("handicapper picks", _at_least(len(entries)), len(entries),
              describe(entries[0]) if entries else "", "iter_betmma_entries"),
        Check("picks with a price", _at_least(len(priced)), len(priced),
              describe(priced[0]) if priced else "", "BETMMA_ODDS_RE",
              "" if priced or not entries else "no '{units}u @{decimal odds}' after the links"),
        Check("positive-ROI picks (stored)", _warn_unless(len(positive)), len(positive),
              describe(positive[0]) if positive else "", "positive_ROI img"),
    ]
    return checks, {"entries": entries}


def eval_ddg(html, event_date=""):
    html = html or ""
    soup = BeautifulSoup(html, "html.parser")
    results = soup.select("a.result__a")
    urls = sc.junkie_article_urls(html)
    picked = sc.pick_junkie_article_url(html, event_date)
    mentions = unquote(html).count("mmajunkie.usatoday.com")
    if urls:
        status, note = PASS, ""
    elif mentions:
        status, note = FAIL, ("mmajunkie links are on the page but not as plain https:// URLs "
                              "(unusual encoding?); junkie_article_urls cannot see them")
    elif results:
        status, note = WARN, "results but no predictions-picks article (not published yet?)"
    else:
        status, note = FAIL, "no search results at all (bot check or changed markup?)"
    checks = [
        Check("result links", PASS if results else WARN, len(results),
              _short(results[0].get_text(strip=True)) if results else "", "a.result__a",
              "diagnostic only; the scraper reads raw URLs"),
        Check("picks article URLs", status, len(urls), _short(picked or "", 250),
              "JUNKIE_URL_RE + pick_junkie_article_url", note),
    ]
    return checks, {"url": picked}


def eval_junkie_article(html, fights=None):
    soup = BeautifulSoup(html or "", "html.parser")
    body = next((s for s in sc.JUNKIE_BODY_SELS if soup.select_one(s)), None)
    text = sc.junkie_article_text(html or "")
    headers = list(sc.JUNKIE_HEADER_RE.finditer(text))
    derived = not fights
    if derived:
        # No UFC.com card to match against: take the pairs from the headers.
        fights = critic_fights([
            {"name_a": m.group(1).strip(), "name_b": m.group(2).strip(), "bout_order": 100 - i}
            for i, m in enumerate(headers)
        ])
    matched = sc._parse_article_main_card_order(text, fights)
    staff = sc.JUNKIE_STAFF_SECTION_RE.search(text)
    staff_entries = sc.JUNKIE_STAFF_ENTRY_RE.findall(staff.group(1)) if staff else []
    prelim = sc.JUNKIE_PRELIM_SECTION_RE.search(text)
    rows = sc.parse_mmajunkie_article(html or "", fights)
    names = {f["a_id"]: f["a_name"] for f in fights} | {f["b_id"]: f["b_name"] for f in fights}
    staff_rows = [r for r in rows if r[2] != "MMA Junkie Staff Consensus"]
    prelim_rows = [r for r in rows if r[2] == "MMA Junkie Staff Consensus"]
    checks = [
        Check("article body", PASS if body else WARN, int(bool(body)), body or "",
              " / ".join(sc.JUNKIE_BODY_SELS), "" if body else "using the whole page"),
        Check("'A vs. B ... Records:' headers", _at_least(len(headers)), len(headers),
              _short(f"{headers[0].group(1)} vs {headers[0].group(2)}") if headers else "",
              "JUNKIE_HEADER_RE"),
        Check("headers matching the card", _at_least(len(matched)), len(matched),
              _short(f"{matched[0]['a_name']} vs {matched[0]['b_name']}") if matched else "",
              "_parse_article_main_card_order",
              "card taken from the headers" if derived else
              ("" if matched else "no header names a fight on the UFC.com card")),
        Check("staff picks section", _at_least(int(bool(staff))), int(bool(staff)),
              selector="JUNKIE_STAFF_SECTION_RE"),
        Check("staff entries", _at_least(len(staff_entries)), len(staff_entries),
              _short(f"{staff_entries[0][0]} {staff_entries[0][1]}: {staff_entries[0][2]}")
              if staff_entries else "", "JUNKIE_STAFF_ENTRY_RE"),
        Check("staff pick rows", _at_least(len(staff_rows)), len(staff_rows),
              _short(f"{staff_rows[0][2]} -> {names.get(staff_rows[0][3], '?')}")
              if staff_rows else "", "parse_mmajunkie_article"),
        Check("prelim consensus rows", _warn_unless(len(prelim_rows)), len(prelim_rows),
              _short(f"{names.get(prelim_rows[0][3], '?')} ({prelim_rows[0][5]})")
              if prelim_rows else "", "JUNKIE_PRELIM_SECTION_RE",
              "" if prelim else "no 'Preliminary card picks' section"),
    ]
    return checks, {"rows": rows}


def eval_reddit(text):
    try:
        data = json.loads(text or "")
    except ValueError:
        start = _short(text, 60)
        return [Check("JSON body", FAIL, 0, start, note="not JSON (a block or login page?)")], {}
    listing = isinstance(data, dict) and isinstance((data.get("data") or {}).get("children"), list)
    posts = ss.parse_reddit_listing(data)
    usable = ss.select_posts(posts, limit=len(posts) or 1, require_relevant=False)
    relevant = ss.select_posts(posts, limit=len(posts) or 1)
    default_ua = config.REDDIT_USER_AGENT == config.REDDIT_USER_AGENT_DEFAULT
    checks = [
        Check("Listing JSON", PASS if listing else FAIL, int(listing),
              data.get("kind", "") if isinstance(data, dict) else type(data).__name__,
              "data.children"),
        Check("posts with a title", _warn_unless(len(posts)), len(posts),
              _short(posts[0]["title"]) if posts else "", "parse_reddit_listing",
              "" if posts else "no posts for this query in the last month"),
        Check("usable posts", _warn_unless(len(usable)) if posts else PASS, len(usable),
              usable[0]["url"] if usable else "", "post_to_row"),
        Check("relevant posts", PASS, len(relevant), _short(relevant[0]["content"]) if relevant else "",
              "is_relevant", "informational"),
        Check("REDDIT_USER_AGENT", WARN if default_ua else PASS, None,
              _short(config.REDDIT_USER_AGENT), note="still the placeholder; set your own"
              if default_ua else ""),
    ]
    return checks, {"posts": posts}


def evaluate(key, body, context=None):
    """Run the checks for one source key on a page body. Returns (checks, info)."""
    context = context or {}
    if key == "ufc_events":
        return eval_events_listing(body, context.get("today"))
    if key == "ufc_card":
        return eval_event_card(body)
    if key == "ufc_results":
        return eval_results_card(body)
    if key == "ufc_athlete":
        return eval_athlete(body)
    if key == "betmma_future":
        return eval_betmma_future(body, context.get("card_fights"))
    if key == "betmma_tips":
        return eval_betmma_tips(body)
    if key in ("ddg", "ddg_past"):
        return eval_ddg(body, context.get("event_date", ""))
    if key == "junkie":
        return eval_junkie_article(body, context.get("fights"))
    if key == "reddit":
        return eval_reddit(body)
    raise ValueError(f"unknown source {key!r}")


def evaluate_capture(path):
    """Checks for a captured fixture file, by its file name. None if unknown."""
    key = FILE_KEYS.get(Path(path).name)
    if key is None:
        return None
    return evaluate(key, Path(path).read_text(encoding="utf-8"))[0]


# ---------------------------------------------------------------------------
# Fetching
# ---------------------------------------------------------------------------


def _with_params(url, params):
    return f"{url}?{urlencode(params)}" if params else url


class Fetcher:
    """Fetches through one client (one politeness delay for all hosts) and
    stops after max_requests requests."""

    def __init__(self, client, max_requests=MAX_REQUESTS):
        self.client = client
        self.max_requests = max_requests
        self.count = 0

    def fetch(self, source, url, params=None, headers=None):
        source.url = _with_params(url, params)
        if self.count >= self.max_requests:
            source.fetch = "skipped"
            source.checks.append(Check("fetch", SKIP, note=f"request budget of {self.max_requests} used up"))
            return None
        self.count += 1
        started = time.monotonic()
        try:
            body = self.client.get_text(url, params=params, headers=headers)
        except DeadlineExceeded:
            source.fetch = "skipped"
            source.checks.append(Check("fetch", SKIP, note="doctor time limit reached"))
            return None
        except FetchError as e:
            source.elapsed = time.monotonic() - started
            source.http_status = e.status_code
            source.error = _short(str(e), 300)
            source.fetch = "network" if e.status_code is None else "http"
            source.checks.append(Check("fetch", FAIL, sample=error_summary(str(e)),
                                       note=fetch_hint(source.key, e)))
            return None
        source.elapsed = time.monotonic() - started
        source.fetch, source.http_status = "ok", 200
        source.size = len(body.encode("utf-8", "replace"))
        source.body = body
        return body


def error_summary(message):
    """Short form of a requests error: 'ProxyError: Unable to connect to proxy;
    Tunnel connection failed: 403 Forbidden' instead of the full urllib3 chain."""
    kind = message.split(":", 1)[0] if ":" in message else ""
    if "Caused by" in message and kind:
        reasons = re.findall(r"'([^']{6,})'", message.split("Caused by", 1)[1])
        if reasons:
            return _short(f"{kind}: {'; '.join(reasons)}", 110)
    return _short(message, 110)


def fetch_hint(key, error):
    code = error.status_code
    if code is None:
        if "circuit open" in str(error):
            return "skipped after repeated failures on this host"
        return ("NETWORK: the site was not reached (DNS, connection, proxy or TLS); "
                "says nothing about the selectors")
    if code in (403, 429):
        hint = f"BLOCKED: HTTP {code} (bot protection or rate limit)"
        if key == "reddit":
            hint += "; set REDDIT_USER_AGENT to your own and retry later"
        return hint
    if code == 404:
        return "HTTP 404: the URL scheme may have changed"
    return f"HTTP {code}"


def make_client():
    return HttpClient(timeout=CHECK_TIMEOUT, max_retries=CHECK_RETRIES, deadline=CHECK_DEADLINE)


def recent_past_event_from_db(db_path=None):
    """Most recent past event with a UFC.com URL in the database (read only)."""
    path = Path(db_path or config.DB_PATH)
    if not path.exists():
        return None
    try:
        conn = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
        try:
            row = conn.execute(
                "SELECT name, date, source_url FROM events WHERE source_url IS NOT NULL "
                "AND source_url != '' AND date != '' AND date < date('now') "
                "ORDER BY date DESC LIMIT 1"
            ).fetchone()
        finally:
            conn.close()
    except sqlite3.Error:
        return None
    return {"name": row[0], "date": row[1], "url": row[2]} if row else None


def run_checks(client, event_url=None, past_event_url=None, athlete=None, db_path=None,
               today=None, max_requests=MAX_REQUESTS):
    """Fetch every source once and evaluate it. Returns ([Source] in report
    order, number of requests made)."""
    fetcher = Fetcher(client, max_requests)
    reports = {}

    def source(key):
        reports[key] = Source(key)
        return reports[key]

    def skipped(key, note):
        source(key).checks.append(Check("fetch", SKIP, note=note))

    def run(key, url, context=None, params=None, headers=None):
        src = source(key)
        body = fetcher.fetch(src, url, params=params, headers=headers)
        if body is None:
            return None
        try:
            checks, info = evaluate(key, body, context)
        except Exception as e:  # noqa: BLE001 - a parser crash is a finding, not a doctor crash
            src.checks.append(Check("parse", FAIL, sample=_short(f"{type(e).__name__}: {e}", 110),
                                    note="the parser raised on this page"))
            return None
        src.checks.extend(checks)
        return info

    # 1. UFC.com listing, next card, a past card, an athlete.
    listing = run("ufc_events", config.UFC_EVENTS_URL, {"today": today}) or {}
    upcoming = (listing.get("upcoming") or [None])[0]
    if upcoming is None:
        upcoming = next((e for e in listing.get("events", []) if not e["date"]), None)

    card_url = event_url or (upcoming or {}).get("url")
    card = run("ufc_card", card_url) if card_url else skipped(
        "ufc_card", "no upcoming event from the listing; pass --event-url URL")
    card_fights = (card or {}).get("fights") or []

    past = (listing.get("past") or [None])[0] or recent_past_event_from_db(db_path)
    past_url = past_event_url or (past or {}).get("url")
    results = run("ufc_results", past_url) if past_url else skipped(
        "ufc_results", "no past event in the listing or database; pass --past-event-url "
        "https://www.ufc.com/event/<slug>")
    past_fights = (results or {}).get("fights") or []

    name = athlete or next((f["name_a"] for f in card_fights or past_fights), None)
    if name:
        run("ufc_athlete", sf.athlete_url(name))
    else:
        skipped("ufc_athlete", "no fighter name from a card; pass --athlete NAME")

    # 2. BetMMA.
    future = run("betmma_future", sc.BETMMA_FUTURE_URL, {"card_fights": card_fights}) or {}
    if future.get("event_id"):
        run("betmma_tips", sc.BETMMA_TIPS_URL.format(event_id=future["event_id"]))
    else:
        skipped("betmma_tips", "no BetMMA event id from the future events page")

    # 3. MMA Junkie via DuckDuckGo: the next event, else a recent past one.
    event = upcoming or (
        {"name": future["events"][0]["title"], "date": ""} if future.get("events") else None)
    article, article_fights = None, card_fights
    if event:
        ddg = run("ddg", sc.DDG_URL, {"event_date": event["date"]},
                  params={"q": sc.junkie_search_query(event["name"])},
                  headers={"Accept": "text/html"}) or {}
        article = ddg.get("url")
    else:
        skipped("ddg", "no event name from ufc.com or BetMMA")
    if not article and past and not past_event_url and "ddg" in reports \
            and reports["ddg"].fetch == "ok":
        ddg = run("ddg_past", sc.DDG_URL, {"event_date": past["date"]},
                  params={"q": sc.junkie_search_query(past["name"])},
                  headers={"Accept": "text/html"}) or {}
        article, article_fights = ddg.get("url"), past_fights
    if article:
        run("junkie", article, {"fights": critic_fights(article_fights)})
    else:
        skipped("junkie", "no picks article URL from the search")

    # 4. Reddit (same request shape as scrape_social's event-level search).
    query = f"{event['name']} predictions" if event else "UFC predictions"
    run("reddit", ss.REDDIT_SEARCH_URL.format(subreddit="MMA"),
        params=ss.reddit_search_params(query, limit=5), headers=ss.reddit_headers())

    return [reports[k] for k in SOURCES if k in reports], fetcher.count


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------


def _counts(sources):
    out = {PASS: 0, WARN: 0, FAIL: 0, SKIP: 0}
    for s in sources:
        for c in s.checks:
            out[c.status] += 1
    return out


def format_check_report(sources, requests_made, now=None):
    now = now or datetime.now(timezone.utc)
    lines = [
        f"UFC scraper doctor: live check, {now:%Y-%m-%d %H:%M} UTC",
        f"{requests_made} request(s) (max {MAX_REQUESTS}), SCRAPE_DELAY {config.SCRAPE_DELAY:g} s, "
        f"timeouts {CHECK_TIMEOUT[0]:g}/{CHECK_TIMEOUT[1]:g} s, no retries",
        "",
    ]
    for s in sources:
        head = f"[{s.status}] {s.title}"
        if s.fetch == "ok":
            head += f"  ({s.size / 1024:.0f} KB, {s.elapsed:.1f} s)"
        lines.append(head)
        if s.url:
            lines.append(f"       {_short(s.url, 110)}")
        for c in s.checks:
            count = "" if c.count is None else str(c.count)
            line = f"   {c.status}  {c.name:<34} {count:>4}"
            if c.sample:
                line += f'  "{c.sample}"'
            lines.append(line.rstrip())
            detail = "; ".join(x for x in (f"[{c.selector}]" if c.selector else "", c.note) if x)
            if detail:
                lines.append(f"         {detail}")
        lines.append("")
    counts = _counts(sources)
    lines.append(f"Checks: {counts[PASS]} PASS, {counts[WARN]} WARN, {counts[FAIL]} FAIL, "
                 f"{counts[SKIP]} SKIP")
    unreachable = [s.title for s in sources if s.fetch == "network"]
    blocked = [s.title for s in sources if s.fetch == "http"]
    if unreachable:
        lines.append(f"Not reached over the network: {', '.join(unreachable)}.")
        lines.append("  Those FAILs say nothing about the selectors: check the connection, "
                     "VPN or proxy and run again.")
    if blocked:
        lines.append(f"Answered with an HTTP error: {', '.join(blocked)}.")
    parse_fails = [s.title for s in sources
                   if s.fetch == "ok" and any(c.status == FAIL for c in s.checks)]
    if parse_fails:
        lines.append(f"Selector or parser FAILs on pages that loaded: {', '.join(parse_fails)}.")
        lines.append("  Capture them (doctor.py capture) and update the parser and its test.")
    if counts[FAIL] == 0:
        lines.append("No FAILs: the scrapers' selectors match the pages fetched.")
    return "\n".join(lines)


def check_payload(sources, requests_made):
    counts = _counts(sources)
    return {
        "command": "check",
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "ok": counts[FAIL] == 0,
        "requests": requests_made,
        "counts": counts,
        "sources": [s.to_dict() for s in sources],
    }


# ---------------------------------------------------------------------------
# capture: trimmed live fixtures
# ---------------------------------------------------------------------------

MAX_FIXTURE_BYTES = 150_000
REMOVE_TAGS = ("script", "style", "noscript", "iframe", "template", "link", "meta")
REMOVE_ATTRS = ("style", "srcset", "sizes")

# Containers kept per source (document order, outermost only). Sources not
# listed here (and pages where nothing matches) keep the whole cleaned page.
KEEP_SELECTORS = {
    "ufc_events": [se.LISTING_CARD_SEL],
    "ufc_card": [se.FIGHT_SEL],
    "ufc_results": [se.FIGHT_SEL],
    "ufc_athlete": [sf.RECORD_SEL, ".c-hero__image", sf.PHOTO_SEL, sf.BIO_FIELD_SEL,
                    sf.STAT_GROUP_SEL, sf.ACCURACY_SEL],
    "ddg": [".results", "#links"],
    "ddg_past": [".results", "#links"],
}


def _clean_soup(html):
    soup = BeautifulSoup(html or "", "html.parser")
    for tag in soup.find_all(REMOVE_TAGS):
        tag.decompose()
    for comment in soup.find_all(string=lambda s: isinstance(s, Comment)):
        comment.extract()
    for tag in soup.find_all(True):
        for attr in REMOVE_ATTRS:
            tag.attrs.pop(attr, None)
    return soup


def _keep_elements(key, soup):
    """Elements to keep for a source, outermost only, in document order."""
    if key == "betmma_tips":
        return [c for c, _a, _b in sc.betmma_fight_sections(soup)]
    if key == "junkie":
        el = next((soup.select_one(s) for s in sc.JUNKIE_BODY_SELS if soup.select_one(s)), None)
        return [el] if el else []
    selectors = KEEP_SELECTORS.get(key)
    if not selectors:
        return []
    kept = []
    for el in soup.select(", ".join(selectors)):
        if any(p in kept for p in el.parents):
            continue
        kept.append(el)
    return kept


def _signature(key, body):
    """What the scraper extracts from a page: trimming must not change it."""
    if key == "ufc_events":
        return se.parse_event_listing(body)
    if key in ("ufc_card", "ufc_results"):
        return se.parse_event_fights(body)
    if key == "ufc_athlete":
        return sf.parse_fighter_page(body)
    if key == "betmma_future":
        return sc.parse_betmma_future_events(body)
    if key == "betmma_tips":
        return [(e["display"], e["picked_id"], e["odds"], e["units"], e["positive_roi"])
                for e in eval_betmma_tips(body)[1]["entries"]]
    if key in ("ddg", "ddg_past"):
        return sc.JUNKIE_URL_RE.findall(body)
    if key == "junkie":
        return [(c.name, c.count) for c in eval_junkie_article(body)[0]]
    return None


def _comment_safe(text):
    return str(text).replace("--", "%2D%2D").replace(">", "%3E")


def _header(url, captured_at, how):
    return (
        f"<!-- LIVE CAPTURE from {_comment_safe(url)}\n"
        f"     captured {captured_at:%Y-%m-%d %H:%M} UTC by scraper/doctor.py capture; "
        f"{_comment_safe(how)}.\n"
        f"     Real markup (not synthetic). Re-capture when the site changes. -->\n"
    )


def trim_html(key, html, max_bytes=MAX_FIXTURE_BYTES):
    """Trimmed page body (no header) and a short description of the trimming.

    Tries, in order: only the containers the selectors use; the whole page
    without scripts, styles and comments; the raw page. The first version
    whose parse result equals the raw page's wins. A version over max_bytes
    is cut (containers: whole containers dropped from the end).
    """
    want = _signature(key, html)
    soup = _clean_soup(html)
    kept = _keep_elements(key, soup)
    if kept:
        parts, size, dropped = [], 0, 0
        for el in kept:
            text = str(el)
            if key == "betmma_tips":
                text = f"<table><tr>{text}</tr></table>"
            if size + len(text) > max_bytes and parts:
                dropped += 1
                continue
            parts.append(text)
            size += len(text)
        body = "<html><body>\n" + "\n".join(parts) + "\n</body></html>\n"
        how = f"kept {len(parts)} container(s) the selectors use"
        if dropped:
            how += f", dropped {dropped} over the size cap"
        if dropped or _signature(key, body) == want:
            return body, how + ", scripts, styles and comments removed"
    body = str(soup)
    how = "whole page, scripts, styles and comments removed"
    if _signature(key, body) != want:
        body, how = html, "raw page (trimming changed the parse result)"
    if len(body) > max_bytes:
        body = body[:max_bytes]
        how += f", cut at {max_bytes} bytes"
    return body, how


def trim_reddit_json(text, max_posts=25):
    """Keep the Listing shape and the post fields scrape_social reads."""
    data = json.loads(text)
    fields_kept = ("title", "selftext", "author", "permalink", "created_utc", "subreddit")
    children = []
    for child in ((data.get("data") or {}).get("children") or [])[:max_posts]:
        post = child.get("data") if isinstance(child, dict) else None
        if not isinstance(post, dict):
            continue
        kept = {k: post.get(k) for k in fields_kept if k in post}
        if isinstance(kept.get("selftext"), str):
            kept["selftext"] = kept["selftext"][:500]
        children.append({"kind": child.get("kind", "t3"), "data": kept})
    return {"kind": data.get("kind", "Listing"), "data": {"children": children}}


def capture_body(source, captured_at):
    """(file text, description) for a fetched source."""
    if source.key == "reddit":
        try:
            trimmed = trim_reddit_json(source.body)
        except (ValueError, AttributeError):
            return None, "not a JSON listing; not saved"
        payload = {
            "_comment": (f"LIVE CAPTURE from {source.url} captured {captured_at:%Y-%m-%d %H:%M} UTC "
                         "by scraper/doctor.py capture; post fields trimmed. Real data, not synthetic."),
            **trimmed,
        }
        return json.dumps(payload, indent=1, ensure_ascii=False) + "\n", "post fields trimmed"
    body, how = trim_html(source.key, source.body)
    return _header(source.url, captured_at, how) + body, how


def write_captures(sources, out_dir, captured_at=None):
    """Write a trimmed fixture per fetched source. Returns [(file, bytes, how)]."""
    captured_at = captured_at or datetime.now(timezone.utc)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    written = []
    for s in sources:
        if s.fetch != "ok" or s.body is None:
            continue
        text, how = capture_body(s, captured_at)
        if text is None:
            written.append((None, 0, f"{s.title}: {how}"))
            continue
        path = out_dir / SOURCES[s.key][1]
        path.write_text(text, encoding="utf-8", newline="\n")
        written.append((path, len(text.encode("utf-8")), how))
    return written


# ---------------------------------------------------------------------------
# dry-run: every scraper against a copy of the database
# ---------------------------------------------------------------------------

DRY_RUN_SCRAPERS = ("scrape_events.py", "scrape_fighters.py", "scrape_social.py",
                    "scrape_critics.py")
DRY_RUN_TIMEOUT = 900


def _backup(src, dest):
    dst = sqlite3.connect(str(dest))
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()


def copy_database(source, dest):
    """Copy `source` to `dest` with the sqlite3 backup API, read-only on the
    source. A missing source gives an empty database with the schema.
    Returns 'copy' or 'empty'."""
    dest = Path(dest)
    if source is not None and Path(source).exists():
        try:
            _backup(sqlite3.connect(Path(source).resolve().as_uri() + "?mode=ro", uri=True), dest)
        except sqlite3.OperationalError:
            # A read-only open of a WAL database can fail when its -shm file
            # is missing; a normal connection still only reads.
            _backup(sqlite3.connect(str(source)), dest)
        mode = "copy"
    else:
        mode = "empty"
    # Apply schema and pending migrations now, as any scraper would first, so
    # the diffs show scraper changes only.
    get_db(str(dest)).close()
    return mode


def file_fingerprint(path):
    path = Path(path)
    if not path.exists():
        return None
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    return (path.stat().st_size, digest)


def snapshot(db_path):
    """{table: (columns, {key: row})} for every user table."""
    conn = sqlite3.connect(str(db_path))
    try:
        tables = [r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' "
            "ORDER BY name")]
        out = {}
        for table in tables:
            info = conn.execute(f'PRAGMA table_info("{table}")').fetchall()
            columns = [r[1] for r in info]
            pk = [r[1] for r in sorted(info, key=lambda r: r[5]) if r[5] > 0]
            key_sql = ", ".join(f'"{c}"' for c in pk) if pk else "rowid"
            col_sql = ", ".join(f'"{c}"' for c in columns)
            rows = {}
            for row in conn.execute(f'SELECT {key_sql}, {col_sql} FROM "{table}"'):
                n = len(pk) or 1
                rows[tuple(row[:n])] = tuple(row[n:])
            out[table] = (columns, rows)
        return out
    finally:
        conn.close()


def diff_snapshots(before, after):
    """{table: {inserted, updated, deleted, columns: {column: rows changed}}},
    only for tables that changed."""
    out = {}
    for table in sorted(set(before) | set(after)):
        columns, old = before.get(table, ([], {}))
        columns, new = after.get(table, (columns, {}))
        inserted = len(new.keys() - old.keys())
        deleted = len(old.keys() - new.keys())
        updated, changed_cols = 0, {}
        for key in old.keys() & new.keys():
            if old[key] != new[key]:
                updated += 1
                for col, a, b in zip(columns, old[key], new[key]):
                    if a != b:
                        changed_cols[col] = changed_cols.get(col, 0) + 1
        if inserted or updated or deleted:
            out[table] = {"inserted": inserted, "updated": updated, "deleted": deleted,
                          "columns": changed_cols}
    return out


def merge_diffs(diffs):
    total = {}
    for d in diffs:
        for table, c in d.items():
            t = total.setdefault(table, {"inserted": 0, "updated": 0, "deleted": 0, "columns": {}})
            for k in ("inserted", "updated", "deleted"):
                t[k] += c[k]
            for col, n in c["columns"].items():
                t["columns"][col] = t["columns"].get(col, 0) + n
    return total


def _run_result(stdout):
    for line in reversed(stdout.splitlines()):
        if line.startswith("UFC_RUN_RESULT "):
            try:
                return json.loads(line[len("UFC_RUN_RESULT "):])
            except ValueError:
                return None
    return None


def run_scraper(script, db_path, timeout=DRY_RUN_TIMEOUT):
    """Run one scraper script against db_path. Returns a result dict."""
    env = dict(os.environ)
    env.update(UFC_DB_PATH=str(db_path), UFC_RECORD_RUNS="0", UFC_RUN_ORIGIN="script",
               PYTHONIOENCODING="utf-8")
    started = time.monotonic()
    try:
        proc = subprocess.run(
            [sys.executable, str(script)], cwd=str(SCRAPER_DIR), env=env,
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout,
        )
        code, out, err = proc.returncode, proc.stdout, proc.stderr
    except subprocess.TimeoutExpired as e:
        code = None
        out = e.stdout if isinstance(e.stdout, str) else (e.stdout or b"").decode("utf-8", "replace")
        err = f"timed out after {timeout} s"
    result = _run_result(out or "")
    return {
        "script": Path(script).name,
        "exit_code": code,
        "status": (result or {}).get("status") or ("timeout" if code is None else "unknown"),
        "seconds": round(time.monotonic() - started, 1),
        "summary": [ln.split(": ", 1)[-1] for ln in (out or "").splitlines()
                    if " summary: " in ln and not ln.startswith("UFC_RUN_RESULT")],
        "tail": [_short(ln, 160) for ln in ((out or "") + (err or "")).strip().splitlines()
                 if not ln.startswith("UFC_RUN_RESULT")][-6:],
        "output": (out or "") + (err or ""),
    }


def run_dry_run(source_db, scripts=None, workdir=None, timeout=DRY_RUN_TIMEOUT, on_step=None):
    """Copy source_db into workdir, run each script against the copy and
    diff the copy before and after each one. Returns a report dict."""
    scripts = [Path(s) for s in (scripts or [SCRAPER_DIR / s for s in DRY_RUN_SCRAPERS])]
    workdir = Path(workdir)
    copy = workdir / "ufc-dry-run.db"
    source_db = Path(source_db) if source_db else None
    if source_db is not None and source_db.exists() and source_db.resolve() == copy.resolve():
        raise ValueError("the dry-run copy would overwrite the source database")
    before_real = file_fingerprint(source_db) if source_db else None
    mode = copy_database(source_db, copy)
    steps = []
    current = snapshot(copy)
    for script in scripts:
        result = run_scraper(script, copy, timeout)
        after = snapshot(copy)
        result["changes"] = diff_snapshots(current, after)
        current = after
        steps.append(result)
        if on_step:
            on_step(result)
    after_real = file_fingerprint(source_db) if source_db else None
    return {
        "command": "dry-run",
        "source": str(source_db) if source_db else None,
        "mode": mode,
        "copy": str(copy),
        "steps": steps,
        "total": merge_diffs(s["changes"] for s in steps),
        "real_db_unchanged": before_real == after_real,
        "ok": all(s["exit_code"] == 0 for s in steps),
    }


def _changes_lines(changes, indent="    "):
    if not changes:
        return [f"{indent}no database changes"]
    lines = []
    for table, c in changes.items():
        cols = ", ".join(sorted(c["columns"]))
        line = f"{indent}{table:<18} +{c['inserted']:<5} ~{c['updated']:<5} -{c['deleted']:<5}"
        lines.append(line + (f" ({cols})" if cols else ""))
    return lines


def format_step(step, verbose=False):
    code = "timeout" if step["exit_code"] is None else f"exit {step['exit_code']}"
    lines = [f"{step['script']:<20} {code:<8} {step['status']:<8} {step['seconds']:.1f} s"]
    lines += [f"    {s}" for s in step["summary"]]
    if verbose:
        lines += [f"    | {ln}" for ln in step["output"].splitlines()]
    elif step["exit_code"] != 0:
        lines += ["    last output:"] + [f"    | {ln}" for ln in step["tail"]]
    lines += _changes_lines(step["changes"])
    return "\n".join(lines)


def format_dry_run_footer(report):
    lines = ["", "Total changes on the copy (+inserted ~updated -deleted):"]
    lines += _changes_lines(report["total"], indent="  ")
    if report["source"]:
        lines.append("Real database unchanged (size and SHA-256 identical)."
                     if report["real_db_unchanged"]
                     else "WARNING: the real database file changed during the run "
                          "(another process wrote to it?).")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def _configure_output(verbose):
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass
    logging.basicConfig(level=logging.DEBUG if verbose else logging.CRITICAL + 1,
                        stream=sys.stderr, format="%(levelname)s %(name)s: %(message)s",
                        force=True)


def _add_target_args(p):
    p.add_argument("--event-url", help="UFC.com event page to check as the next card")
    p.add_argument("--past-event-url", help="UFC.com event page with results to check")
    p.add_argument("--athlete", help="fighter name for the athlete page check")
    p.add_argument("-v", "--verbose", action="store_true", help="log every request to stderr")


def build_parser():
    parser = argparse.ArgumentParser(
        prog="doctor.py", description="Verify the scrapers against the live sites.")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("check", help="fetch each source once and check the selectors")
    _add_target_args(p)
    p.add_argument("--json", action="store_true", help="print a JSON report")
    p = sub.add_parser("dry-run", help="run every scraper against a copy of the database")
    p.add_argument("--db", help="database to copy (default: UFC_DB_PATH or database/ufc.db)")
    p.add_argument("--json", action="store_true", help="print a JSON report")
    p.add_argument("--keep", action="store_true", help="keep the copy and print its path")
    p.add_argument("-v", "--verbose", action="store_true", help="print each scraper's full output")
    p = sub.add_parser("capture", help="save trimmed live pages as test fixtures")
    p.add_argument("--out", default=str(SCRAPER_DIR / "tests" / "fixtures" / "live"),
                   help="output directory (default: scraper/tests/fixtures/live)")
    _add_target_args(p)
    return parser


def cmd_check(args, client=None, out=None):
    out = out or sys.stdout
    sources, made = run_checks(client or make_client(), args.event_url, args.past_event_url,
                               args.athlete)
    if args.json:
        out.write(json.dumps(check_payload(sources, made), indent=2) + "\n")
    else:
        out.write(format_check_report(sources, made) + "\n")
    return 1 if _counts(sources)[FAIL] else 0


def cmd_capture(args, client=None, out=None):
    out = out or sys.stdout
    sources, made = run_checks(client or make_client(), args.event_url, args.past_event_url,
                               args.athlete)
    written = write_captures(sources, args.out)
    out.write(f"UFC scraper doctor: capture ({made} request(s)) into {args.out}\n")
    for path, size, how in written:
        if path is None:
            out.write(f"  skipped  {how}\n")
        else:
            out.write(f"  wrote    {path.name:<30} {size / 1024:6.1f} KB  {how}\n")
    missing = [s.title for s in sources if s.fetch != "ok"]
    if missing:
        out.write(f"  not captured (not fetched): {', '.join(missing)}\n")
    saved = [w for w in written if w[0] is not None]
    if saved:
        out.write("Check the files, then run the tests (tests/test_live_fixtures.py) "
                  "and commit them.\n")
    return 0 if saved else 1


def cmd_dry_run(args, scripts=None, out=None):
    out = out or sys.stdout
    source = (Path(args.db) if args.db else Path(config.DB_PATH)).resolve()
    tmp = tempfile.mkdtemp(prefix="ufc-doctor-")
    try:
        if not args.json:
            out.write("UFC scraper doctor: dry run (the real database is only read)\n")
            out.write(f"source  {source}{'' if source.exists() else ' (missing: using an empty schema database)'}\n\n")
            out.flush()
        report = run_dry_run(
            source, scripts, tmp,
            on_step=None if args.json else
            (lambda step: (out.write(format_step(step, args.verbose) + "\n"), out.flush())),
        )
        if args.json:
            for step in report["steps"]:
                step.pop("output", None)
            out.write(json.dumps(report, indent=2) + "\n")
        else:
            out.write(format_dry_run_footer(report) + "\n")
            if args.keep:
                out.write(f"Copy kept at {report['copy']}\n")
        return 0 if report["ok"] and report["real_db_unchanged"] else 1
    finally:
        if not args.keep:
            shutil.rmtree(tmp, ignore_errors=True)


def main(argv=None):
    args = build_parser().parse_args(argv)
    _configure_output(getattr(args, "verbose", False))
    if args.command == "check":
        return cmd_check(args)
    if args.command == "capture":
        return cmd_capture(args)
    return cmd_dry_run(args)


if __name__ == "__main__":
    sys.exit(main())
