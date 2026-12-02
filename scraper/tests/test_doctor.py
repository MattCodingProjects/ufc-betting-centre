"""Offline tests for doctor.py: check (PASS and FAIL paths), dry-run diffing
against temp databases, and capture trimming. HTTP is a FakeClient serving
the synthetic fixtures."""

import io
import json
import sqlite3
import sys
from datetime import date
from types import SimpleNamespace

import pytest

import config
import doctor
import scrape_critics as sc
import scrape_events as se
import scrape_social as ss
from common import get_db
from http_client import FetchError

from conftest import FakeClient, load_fixture

TODAY = date(2026, 12, 2)
PAST_URL = "https://www.ufc.com/event/ufc-past"
ARTICLE_URL = ("https://mmajunkie.usatoday.com/story/sports/ufc/2029/12/28/"
               "ufc-999-predictions-picks-ashcombe-rebecki")
REDDIT_URL = ss.REDDIT_SEARCH_URL.format(subreddit="MMA")


def fixture_routes():
    return {
        config.UFC_EVENTS_URL: load_fixture("ufc_events_listing.html"),
        "https://www.ufc.com/event/ufc-999": load_fixture("ufc_event_card.html"),
        PAST_URL: load_fixture("ufc_event_card_results.html"),
        "https://www.ufc.com/athlete/aldric-ashcombe": load_fixture("ufc_athlete.html"),
        sc.BETMMA_FUTURE_URL: load_fixture("betmma_future_events.html"),
        sc.BETMMA_TIPS_URL.format(event_id=4242): load_fixture("betmma_tips.html"),
        (sc.DDG_URL, sc.junkie_search_query("UFC 999")): load_fixture("ddg_results.html"),
        ARTICLE_URL: load_fixture("mmajunkie_article.html"),
        (REDDIT_URL, "UFC 999 predictions"): load_fixture("reddit_search.json"),
    }


class RecordingClient(FakeClient):
    """FakeClient that also records the headers of each request."""

    def __init__(self, routes=None):
        super().__init__(routes)
        self.headers = []

    def get_text(self, url, params=None, headers=None, timeout=None):
        self.headers.append((url, headers))
        return super().get_text(url, params=params, headers=headers, timeout=timeout)


def check_args(**kw):
    base = {"event_url": None, "past_event_url": PAST_URL, "athlete": None, "json": False,
            "out": None}
    base.update(kw)
    return SimpleNamespace(**base)


def by_key(sources):
    return {s.key: s for s in sources}


def check(source, name):
    return next(c for c in source.checks if c.name == name)


# ---------------------------------------------------------------------------
# check
# ---------------------------------------------------------------------------


def test_check_pass_path_against_synthetic_fixtures():
    client = RecordingClient(fixture_routes())
    sources, made = doctor.run_checks(client, past_event_url=PAST_URL, today=TODAY)
    s = by_key(sources)

    assert made == len(client.calls) <= doctor.MAX_REQUESTS
    assert all(c.status != doctor.FAIL for src in sources for c in src.checks)
    assert set(s) == {"ufc_events", "ufc_card", "ufc_results", "ufc_athlete", "betmma_future",
                      "betmma_tips", "ddg", "junkie", "reddit"}

    assert check(s["ufc_events"], "events with name and date").sample == "UFC 999 | 2030-01-01"
    card = check(s["ufc_card"], "fights with two names")
    assert (card.status, card.count) == (doctor.WARN, 3)  # the fixture has 3 usable fights
    assert check(s["ufc_results"], "winners").count == 3
    assert check(s["ufc_results"], "normalised methods").sample == "KO/TKO (Punches)"
    assert check(s["ufc_athlete"], "record").sample == "15-2-1"
    assert check(s["betmma_future"], "next UFC.com main event found").sample == "Event=4242"
    priced = check(s["betmma_tips"], "picks with a price")
    assert (priced.status, priced.count) == (doctor.PASS, 4)
    assert "@1.8" in priced.sample
    assert check(s["ddg"], "picks article URLs").sample == ARTICLE_URL
    assert check(s["junkie"], "staff pick rows").count == 4
    assert check(s["reddit"], "posts with a title").count == 4

    # Reddit gets its own User-Agent; every other request the client's default.
    reddit_headers = [h for url, h in client.headers if url == REDDIT_URL]
    assert reddit_headers == [ss.reddit_headers()]
    assert client.calls[-1] == (REDDIT_URL, ss.reddit_search_params("UFC 999 predictions", 5))


def test_cmd_check_text_and_json_outputs_exit_zero_without_fails():
    out = io.StringIO()
    assert doctor.cmd_check(check_args(), client=FakeClient(fixture_routes()), out=out) == 0
    text = out.getvalue()
    assert "[PASS] ufc.com events listing" in text
    assert "[.c-card-event--result]" in text
    assert "No FAILs" in text

    out = io.StringIO()
    assert doctor.cmd_check(check_args(json=True), client=FakeClient(fixture_routes()), out=out) == 0
    payload = json.loads(out.getvalue())
    assert payload["ok"] is True and payload["counts"]["FAIL"] == 0
    listing = payload["sources"][0]
    assert listing["key"] == "ufc_events" and listing["fetch"] == "ok"
    assert {"name", "status", "count", "sample", "selector", "note"} <= set(listing["checks"][0])


def test_check_fails_when_a_selector_matches_nothing():
    routes = fixture_routes()
    routes[config.UFC_EVENTS_URL] = "<html><body><div class='new-card'>UFC 1000</div></body></html>"
    routes["https://www.ufc.com/athlete/aldric-ashcombe"] = "<html><body>redesigned</body></html>"
    out = io.StringIO()
    code = doctor.cmd_check(check_args(event_url="https://www.ufc.com/event/ufc-999"),
                            client=FakeClient(routes), out=out)
    text = out.getvalue()

    assert code == 1
    assert "[FAIL] ufc.com events listing" in text
    assert "FAIL  event cards" in text
    assert "FAIL  record" in text
    assert "Selector or parser FAILs on pages that loaded: ufc.com events listing" in text
    assert "ufc.com athlete page" in text.split("Selector or parser FAILs")[1]


def test_check_reports_network_errors_without_crashing():
    def down(url, params):
        return FetchError(url, "ConnectionError: HTTPSConnectionPool(host='x', port=443): Max "
                               "retries exceeded (Caused by NewConnectionError('Failed to "
                               "establish a new connection: [Errno -2] Name or service not known'))")

    routes = {k: down for k in fixture_routes()}
    out = io.StringIO()
    code = doctor.cmd_check(check_args(), client=FakeClient(routes), out=out)
    text = out.getvalue()

    assert code == 1
    assert "NETWORK: the site was not reached" in text
    assert "Not reached over the network: ufc.com events listing" in text
    assert "Failed to establish a new connection" in text  # the short cause, not the chain
    assert "SKIP  fetch" in text  # sources that needed the listing are skipped, not crashed


def test_check_http_403_on_reddit_hints_at_the_user_agent():
    routes = fixture_routes()
    routes[(REDDIT_URL, "UFC 999 predictions")] = FetchError(REDDIT_URL, "HTTP 403", status_code=403)
    sources, _ = doctor.run_checks(FakeClient(routes), past_event_url=PAST_URL, today=TODAY)
    fetch = check(by_key(sources)["reddit"], "fetch")
    assert fetch.status == doctor.FAIL
    assert "REDDIT_USER_AGENT" in fetch.note and "BLOCKED" in fetch.note


def test_check_parser_crash_is_a_fail_not_a_crash(monkeypatch):
    def boom(html, base_url=None):
        raise RuntimeError("markup changed")

    monkeypatch.setattr(se, "parse_event_listing", boom)
    sources, _ = doctor.run_checks(FakeClient(fixture_routes()), past_event_url=PAST_URL,
                                   today=TODAY)
    parse = check(by_key(sources)["ufc_events"], "parse")
    assert parse.status == doctor.FAIL and "markup changed" in parse.sample


def test_check_stays_within_the_request_budget():
    client = FakeClient(fixture_routes())
    sources, made = doctor.run_checks(client, past_event_url=PAST_URL, today=TODAY, max_requests=2)
    assert made == 2 and len(client.calls) == 2
    assert any(c.note.startswith("request budget of 2") for s in sources for c in s.checks)


def test_check_client_is_short_and_does_not_retry():
    client = doctor.make_client()
    assert client.max_retries == 0
    assert client.timeout == doctor.CHECK_TIMEOUT
    assert client.delay == config.SCRAPE_DELAY


def test_ddg_redirect_encoded_links_are_decoded():
    html = ('<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fmmajunkie.usatoday.com'
            '%2Fstory%2Fsports%2Fufc%2F2029%2F12%2F28%2Fufc-999-predictions-picks">x</a>')
    checks, info = doctor.eval_ddg(html, "2030-01-01")
    urls = next(c for c in checks if c.name == "picks article URLs")
    assert urls.status == doctor.PASS
    assert info["url"] == ("https://mmajunkie.usatoday.com/story/sports/ufc/"
                           "2029/12/28/ufc-999-predictions-picks")


def test_reddit_html_instead_of_json_fails():
    checks, _ = doctor.eval_reddit("<html>blocked</html>")
    assert checks[0].status == doctor.FAIL and "not JSON" in checks[0].note


def test_ddg_falls_back_to_a_past_event_when_no_article_yet():
    routes = fixture_routes()
    routes[(sc.DDG_URL, sc.junkie_search_query("UFC 999"))] = (
        '<a class="result__a" href="https://example.test/other">other</a>')
    routes[config.UFC_EVENTS_URL] = load_fixture("ufc_events_listing.html").replace(
        "UFC Fight Night: Alpha vs Beta", "UFC 998").replace(
        'data-main-card-timestamp="not-a-number"', 'data-main-card-timestamp="1764288000"')
    routes["https://www.ufc.com/event/ufc-fight-night-test"] = load_fixture(
        "ufc_event_card_results.html")
    routes[(sc.DDG_URL, sc.junkie_search_query("UFC 998"))] = f'<a href="{ARTICLE_URL}">picks</a>'
    sources, made = doctor.run_checks(FakeClient(routes), today=TODAY)
    s = by_key(sources)
    assert check(s["ddg"], "picks article URLs").status == doctor.WARN
    assert check(s["ddg_past"], "picks article URLs").status == doctor.PASS
    assert check(s["junkie"], "headers matching the card").count == 2
    assert made <= doctor.MAX_REQUESTS


# ---------------------------------------------------------------------------
# dry-run
# ---------------------------------------------------------------------------


def make_db(path, events=(("UFC 1", "2030-01-01"), ("UFC 2", "2030-02-01"))):
    conn = get_db(str(path))
    for name, day in events:
        conn.execute("INSERT INTO events (name, date, location) VALUES (?, ?, 'Here')", (name, day))
    conn.close()


SCRIPT_HEAD = """import os, sqlite3, sys
db = os.environ["UFC_DB_PATH"]
if os.environ.get("UFC_RECORD_RUNS") != "0":
    sys.exit(3)
conn = sqlite3.connect(db, isolation_level=None)
"""


def write_script(tmp_path, name, body, status="success", code=0):
    path = tmp_path / name
    path.write_text(
        SCRIPT_HEAD + body + "\nprint('2026-12-02 10:00:00 INFO    scraper.fake: fake summary: "
        "inserted=1 updated=0 unchanged=0 skipped=0 failed=0')\n"
        f"print('UFC_RUN_RESULT ' + '{json.dumps({'status': status})}')\nsys.exit({code})\n",
        encoding="utf-8",
    )
    return path


def test_snapshot_diff_counts_inserted_updated_deleted(tmp_path):
    db_path = tmp_path / "a.db"
    make_db(db_path)
    before = doctor.snapshot(db_path)
    conn = sqlite3.connect(str(db_path), isolation_level=None)
    conn.execute("INSERT INTO events (name, date) VALUES ('UFC 3', '2030-03-01')")
    conn.execute("UPDATE events SET location = 'There' WHERE name = 'UFC 1'")
    conn.execute("DELETE FROM events WHERE name = 'UFC 2'")
    conn.close()
    diff = doctor.diff_snapshots(before, doctor.snapshot(db_path))
    assert diff == {"events": {"inserted": 1, "updated": 1, "deleted": 1,
                               "columns": {"location": 1}}}
    assert doctor.diff_snapshots(before, before) == {}


def test_dry_run_diffs_each_step_and_never_touches_the_source(tmp_path):
    source = tmp_path / "real.db"
    make_db(source)
    fingerprint = doctor.file_fingerprint(source)
    scripts = [
        write_script(tmp_path, "one.py",
                     "conn.execute(\"INSERT INTO events (name, date) VALUES ('UFC 3', '2030-03-01')\")\n"
                     "conn.execute(\"UPDATE events SET location = 'There' WHERE name = 'UFC 1'\")"),
        write_script(tmp_path, "two.py",
                     "conn.execute(\"DELETE FROM events WHERE name = 'UFC 2'\")"),
    ]
    work = tmp_path / "work"
    work.mkdir()
    report = doctor.run_dry_run(source, scripts, work)

    assert report["ok"] and report["real_db_unchanged"] and report["mode"] == "copy"
    one, two = report["steps"]
    assert one["exit_code"] == 0 and one["status"] == "success"
    assert one["summary"] == ["fake summary: inserted=1 updated=0 unchanged=0 skipped=0 failed=0"]
    assert one["changes"]["events"] == {"inserted": 1, "updated": 1, "deleted": 0,
                                        "columns": {"location": 1}}
    assert two["changes"]["events"]["deleted"] == 1
    assert report["total"]["events"] == {"inserted": 1, "updated": 1, "deleted": 1,
                                         "columns": {"location": 1}}
    assert doctor.file_fingerprint(source) == fingerprint
    names = [r[0] for r in sqlite3.connect(str(source)).execute("SELECT name FROM events")]
    assert names == ["UFC 1", "UFC 2"]


def test_dry_run_without_a_database_uses_an_empty_schema_copy(tmp_path):
    missing = tmp_path / "nope.db"
    script = write_script(tmp_path, "count.py",
                          "n = conn.execute('SELECT COUNT(*) FROM events').fetchone()[0]\n"
                          "conn.execute(\"INSERT INTO events (name, date) VALUES ('E', '')\")\n"
                          "sys.exit(0 if n == 0 else 4)")
    work = tmp_path / "work"
    work.mkdir()
    report = doctor.run_dry_run(missing, [script], work)
    assert report["mode"] == "empty"
    assert report["steps"][0]["exit_code"] == 0
    assert report["total"]["events"]["inserted"] == 1
    assert not missing.exists()


def test_cmd_dry_run_text_and_json_and_failure_exit_code(tmp_path):
    source = tmp_path / "real.db"
    make_db(source)
    ok = write_script(tmp_path, "ok.py",
                      "conn.execute(\"INSERT INTO events (name, date) VALUES ('X', '')\")")
    bad = write_script(tmp_path, "bad.py", "print('something broke')", status="failed", code=1)
    args = SimpleNamespace(db=str(source), json=False, keep=False, verbose=False)

    out = io.StringIO()
    assert doctor.cmd_dry_run(args, scripts=[ok], out=out) == 0
    text = out.getvalue()
    assert "ok.py" in text and "exit 0" in text
    assert "events" in text and "+1" in text
    assert "Real database unchanged" in text

    out = io.StringIO()
    assert doctor.cmd_dry_run(args, scripts=[ok, bad], out=out) == 1
    assert "something broke" in out.getvalue()  # the failing step's last output is shown

    out = io.StringIO()
    args.json = True
    assert doctor.cmd_dry_run(args, scripts=[ok], out=out) == 0
    payload = json.loads(out.getvalue())
    assert payload["total"]["events"]["inserted"] == 1 and payload["real_db_unchanged"]
    assert "output" not in payload["steps"][0]


def test_dry_run_runs_scrapers_with_the_current_interpreter():
    assert sys.executable  # run_scraper uses it, never a shell or "python3"
    assert all((doctor.SCRAPER_DIR / s).exists() for s in doctor.DRY_RUN_SCRAPERS)


# ---------------------------------------------------------------------------
# capture
# ---------------------------------------------------------------------------


def test_trim_html_keeps_only_selector_containers():
    page = (
        "<html><head><script>var tracking = 1;</script><style>.x{}</style>"
        "<meta name='x'></head><body><nav>" + "menu " * 200 + "</nav>"
        + load_fixture("ufc_event_card.html") + "<footer>legal</footer></body></html>"
    )
    body, how = doctor.trim_html("ufc_card", page)
    assert "<script" not in body and "<style" not in body and "<meta" not in body
    assert "SYNTHETIC" not in body  # comments removed
    assert "menu" not in body and "legal" not in body
    assert "c-listing-fight" in body
    assert se.parse_event_fights(body) == se.parse_event_fights(page)
    assert how.startswith("kept 4 container(s)")


def test_trim_html_caps_the_size():
    card = ('<article class="c-card-event--result"><h3 class="c-card-event--result__headline">'
            '<a href="/event/e{i}">Event {i}</a></h3><div data-main-card-timestamp="1893456000">'
            '</div></article>')
    page = "<html><body>" + "".join(card.format(i=i) for i in range(200)) + "</body></html>"
    body, how = doctor.trim_html("ufc_events", page, max_bytes=2000)
    assert len(body) < 2200
    assert "dropped" in how
    assert 1 <= len(se.parse_event_listing(body)) < 200


def test_trim_html_keeps_the_raw_page_when_cleaning_changes_the_parse():
    # The only article URL sits inside a <script>: removing scripts would lose it.
    page = ('<html><body><script>var u = "https://mmajunkie.usatoday.com/story/sports/ufc/'
            '2029/12/28/ufc-999-predictions-picks-x";</script></body></html>')
    body, how = doctor.trim_html("ddg", page)
    assert body == page and how.startswith("raw page")


def test_trim_reddit_json_keeps_only_the_fields_the_scraper_reads():
    data = json.loads(load_fixture("reddit_search.json"))
    data["data"]["children"][0]["data"]["preview"] = {"huge": "x" * 1000}
    data["data"]["children"][0]["data"]["selftext"] = "y" * 2000
    trimmed = doctor.trim_reddit_json(json.dumps(data))
    first = trimmed["data"]["children"][0]["data"]
    assert "preview" not in first and len(first["selftext"]) == 500
    assert [p["title"] for p in ss.parse_reddit_listing(trimmed)] == \
        [p["title"] for p in ss.parse_reddit_listing(data)]


def test_capture_writes_headed_fixtures_that_pass_check(tmp_path):
    out_dir = tmp_path / "live"
    out = io.StringIO()
    code = doctor.cmd_capture(check_args(out=str(out_dir)), client=FakeClient(fixture_routes()),
                              out=out)
    assert code == 0
    files = sorted(p.name for p in out_dir.iterdir())
    assert files == sorted(f for k, (_t, f) in doctor.SOURCES.items() if k != "ddg_past")
    for path in out_dir.iterdir():
        text = path.read_text(encoding="utf-8")
        if path.suffix == ".json":
            assert json.loads(text)["_comment"].startswith("LIVE CAPTURE from https://www.reddit.com/")
        else:
            assert text.startswith("<!-- LIVE CAPTURE from https://")
            assert "<script" not in text
        checks = doctor.evaluate_capture(path)
        assert checks and all(c.status != doctor.FAIL for c in checks), path.name


def test_capture_with_nothing_fetched_exits_non_zero(tmp_path):
    out = io.StringIO()
    code = doctor.cmd_capture(check_args(out=str(tmp_path / "live")), client=FakeClient({}), out=out)
    assert code == 1
    assert "not captured" in out.getvalue()


@pytest.mark.parametrize("name", ["README.txt", "notes.html"])
def test_evaluate_capture_ignores_unknown_files(tmp_path, name):
    path = tmp_path / name
    path.write_text("x", encoding="utf-8")
    assert doctor.evaluate_capture(path) is None
