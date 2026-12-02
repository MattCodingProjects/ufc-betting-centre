from datetime import datetime, timezone

import pytest
import requests

from http_client import DeadlineExceeded, FetchError, HttpClient, parse_retry_after


class FakeResponse:
    def __init__(self, status=200, text="ok", headers=None):
        self.status_code = status
        self.text = text
        self.content = text.encode()
        self.headers = headers or {}

    def json(self):
        import json

        return json.loads(self.text)


class FakeSession:
    """Returns queued responses (or raises queued exceptions) in order."""

    def __init__(self, *outcomes):
        self.outcomes = list(outcomes)
        self.headers = {}
        self.calls = []

    def get(self, url, params=None, headers=None, timeout=None):
        self.calls.append({"url": url, "params": params, "timeout": timeout})
        outcome = self.outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


class FakeClock:
    def __init__(self):
        self.now = 1000.0
        self.sleeps = []

    def clock(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds


def make_client(session, clock=None, **kw):
    clock = clock or FakeClock()
    kw.setdefault("delay", 0)
    kw.setdefault("max_retries", 3)
    client = HttpClient(session=session, sleep=clock.sleep, clock=clock.clock, **kw)
    return client, clock


def test_success_first_try_sets_timeout_and_browser_ua():
    session = FakeSession(FakeResponse(200, "hello"))
    client, clock = make_client(session, timeout=(3, 7))
    assert client.get_text("https://x.test/a") == "hello"
    assert session.calls[0]["timeout"] == (3, 7)
    assert "Mozilla/5.0" in session.headers["User-Agent"]
    assert clock.sleeps == []


def test_custom_headers_override_user_agent():
    session = FakeSession()
    HttpClient(session=session, headers={"User-Agent": "UFCBettingCentre/1.0"})
    assert session.headers["User-Agent"] == "UFCBettingCentre/1.0"


def test_retries_5xx_with_exponential_backoff_then_succeeds(monkeypatch):
    monkeypatch.setattr("http_client.random.uniform", lambda a, b: 0)
    session = FakeSession(FakeResponse(503), FakeResponse(502), FakeResponse(200, "done"))
    client, clock = make_client(session, backoff_base=1.0)
    assert client.get_text("https://x.test/a") == "done"
    assert len(session.calls) == 3
    assert clock.sleeps == [1.0, 2.0]


def test_honours_retry_after_seconds_on_429():
    session = FakeSession(FakeResponse(429, headers={"Retry-After": "7"}), FakeResponse(200))
    client, clock = make_client(session)
    client.get("https://x.test/a")
    assert clock.sleeps == [7.0]


def test_retry_after_is_capped_by_backoff_max():
    session = FakeSession(FakeResponse(429, headers={"Retry-After": "3600"}), FakeResponse(200))
    client, clock = make_client(session, backoff_max=30)
    client.get("https://x.test/a")
    assert clock.sleeps == [30]


def test_gives_up_after_max_retries_with_status():
    session = FakeSession(*[FakeResponse(500) for _ in range(3)])
    client, _ = make_client(session, max_retries=2)
    with pytest.raises(FetchError) as exc:
        client.get("https://x.test/a")
    assert exc.value.status_code == 500
    assert len(session.calls) == 3


def test_404_is_not_retried():
    session = FakeSession(FakeResponse(404))
    client, clock = make_client(session)
    with pytest.raises(FetchError) as exc:
        client.get("https://x.test/missing")
    assert exc.value.status_code == 404
    assert len(session.calls) == 1
    assert clock.sleeps == []


def test_connection_errors_and_timeouts_are_retried():
    session = FakeSession(
        requests.ConnectionError("reset"), requests.Timeout("slow"), FakeResponse(200, "ok")
    )
    client, clock = make_client(session)
    assert client.get_text("https://x.test/a") == "ok"
    assert len(clock.sleeps) == 2


def test_truncated_and_undecodable_bodies_are_retried():
    # A connection dropped mid-body (ChunkedEncodingError) or a garbled gzip
    # body (ContentDecodingError) is transient: retry instead of giving up.
    session = FakeSession(
        requests.exceptions.ChunkedEncodingError("Connection broken: IncompleteRead"),
        requests.exceptions.ContentDecodingError("Received response with content-encoding: gzip"),
        FakeResponse(200, "ok"),
    )
    client, clock = make_client(session)
    assert client.get_text("https://x.test/a") == "ok"
    assert len(session.calls) == 3 and len(clock.sleeps) == 2


def test_truncated_body_exhausted_counts_for_the_breaker():
    session = FakeSession(*[requests.exceptions.ChunkedEncodingError("broken")] * 2)
    client, _ = make_client(session, max_retries=1)
    with pytest.raises(FetchError) as exc:
        client.get("https://x.test/a")
    assert exc.value.status_code is None
    assert client._host_failures["x.test"] == 1


def test_connection_error_exhausted_raises_fetch_error_without_status():
    session = FakeSession(requests.ConnectionError("down"), requests.ConnectionError("down"))
    client, _ = make_client(session, max_retries=1)
    with pytest.raises(FetchError) as exc:
        client.get("https://x.test/a")
    assert exc.value.status_code is None


def test_other_request_exceptions_are_not_retried():
    session = FakeSession(requests.exceptions.InvalidURL("bad"))
    client, _ = make_client(session)
    with pytest.raises(FetchError):
        client.get("nonsense")
    assert len(session.calls) == 1


def test_politeness_delay_between_requests():
    session = FakeSession(FakeResponse(200), FakeResponse(200), FakeResponse(200))
    client, clock = make_client(session, delay=2.0)
    client.get("https://x.test/1")
    clock.now += 0.5  # caller spent 0.5s parsing
    client.get("https://x.test/2")
    client.get("https://x.test/3")
    assert clock.sleeps == [1.5, 2.0]


def test_get_json_invalid_body_raises_fetch_error():
    session = FakeSession(FakeResponse(200, "<html>blocked</html>"))
    client, _ = make_client(session)
    with pytest.raises(FetchError):
        client.get_json("https://x.test/api")


@pytest.mark.parametrize(
    "value,expected",
    [(None, None), ("", None), ("12", 12.0), ("soon", None)],
)
def test_parse_retry_after_simple(value, expected):
    assert parse_retry_after(value) == expected


def test_parse_retry_after_http_date():
    now = datetime(2030, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
    assert parse_retry_after("Tue, 01 Jan 2030 12:00:45 GMT", now=now) == 45.0
    assert parse_retry_after("Tue, 01 Jan 2030 11:00:00 GMT", now=now) == 0.0


def test_circuit_breaker_stops_hammering_a_dead_host():
    session = FakeSession(*[requests.ConnectionError("down") for _ in range(4)], FakeResponse(200))
    client, _ = make_client(session, max_retries=1, breaker_threshold=2)
    for _ in range(2):
        with pytest.raises(FetchError):
            client.get("https://dead.test/a")
    assert len(session.calls) == 4
    with pytest.raises(FetchError, match="circuit open"):
        client.get("https://dead.test/b")
    assert len(session.calls) == 4  # no request made
    # other hosts are unaffected
    session.outcomes = [FakeResponse(200, "fine")]
    assert client.get_text("https://alive.test/") == "fine"


def test_404s_do_not_trip_the_breaker():
    session = FakeSession(*[FakeResponse(404) for _ in range(5)])
    client, _ = make_client(session, breaker_threshold=2)
    for _ in range(5):
        with pytest.raises(FetchError):
            client.get("https://x.test/missing")
    assert len(session.calls) == 5


def test_success_resets_breaker_count():
    session = FakeSession(FakeResponse(500), FakeResponse(200), FakeResponse(500), FakeResponse(200))
    client, _ = make_client(session, max_retries=0, breaker_threshold=2)
    with pytest.raises(FetchError):
        client.get("https://x.test/1")
    client.get("https://x.test/2")
    with pytest.raises(FetchError):
        client.get("https://x.test/3")
    assert client.get_text("https://x.test/4") == "ok"


# --- run deadline -------------------------------------------------------------


def test_default_deadline_comes_from_config(monkeypatch):
    import config

    monkeypatch.setattr(config, "SCRAPER_RUN_DEADLINE", 123.0)
    client, clock = make_client(FakeSession())
    assert client.time_left() == 123.0
    clock.now += 200
    assert client.deadline_reached


def test_no_request_is_made_after_the_deadline():
    session = FakeSession(FakeResponse(200, "first"), FakeResponse(200, "never"))
    client, clock = make_client(session, deadline=100)
    assert client.get_text("https://x.test/a") == "first"
    clock.now += 100
    with pytest.raises(FetchError, match="deadline") as exc:
        client.get("https://x.test/b")
    assert isinstance(exc.value, DeadlineExceeded)
    assert len(session.calls) == 1
    # Deadline refusals are not host failures: the breaker stays closed.
    assert client._host_failures.get("x.test", 0) == 0


def test_retry_after_sleep_never_crosses_the_deadline():
    # 429 with Retry-After: 60 at t=0 and a 30 s deadline: the client must not
    # sleep past the deadline; it gives up at once with the 429.
    session = FakeSession(FakeResponse(429, headers={"Retry-After": "60"}), FakeResponse(200))
    client, clock = make_client(session, deadline=30)
    with pytest.raises(FetchError) as exc:
        client.get("https://x.test/a")
    assert exc.value.status_code == 429
    assert clock.sleeps == []
    assert len(session.calls) == 1


def test_backoff_within_the_deadline_still_retries(monkeypatch):
    monkeypatch.setattr("http_client.random.uniform", lambda a, b: 0)
    session = FakeSession(FakeResponse(503), FakeResponse(200, "ok"))
    client, clock = make_client(session, deadline=30, backoff_base=1.0)
    assert client.get_text("https://x.test/a") == "ok"
    assert clock.sleeps == [1.0]


def test_per_request_timeout_is_capped_by_time_left():
    session = FakeSession(FakeResponse(200), FakeResponse(200))
    client, clock = make_client(session, deadline=100, timeout=(10, 25))
    client.get("https://x.test/a")
    assert session.calls[0]["timeout"] == (10, 25)
    clock.now += 92  # 8 s left
    client.get("https://x.test/b")
    assert session.calls[1]["timeout"] == (8, 8)


def test_deadline_bounds_a_slow_site_run():
    """Reviewer's scenario: every first attempt hits the 25 s read timeout, the
    retry answers in 2 s. 26 athlete pages used to take ~750 s, past the
    refresh route's 600 s kill; the deadline stops new requests at 540 s."""
    clock = FakeClock()
    start = clock.now

    class SlowSession:
        headers = {}
        seen = set()

        def get(self, url, params=None, headers=None, timeout=None):
            if url not in self.seen:
                self.seen.add(url)
                clock.now += timeout[1]
                raise requests.ReadTimeout("read timed out")
            clock.now += 2
            return FakeResponse(200)

    client = HttpClient(session=SlowSession(), sleep=clock.sleep, clock=clock.clock,
                        delay=1, timeout=(10, 25), max_retries=3, deadline=540)
    ok = refused = 0
    for i in range(26):
        try:
            client.get(f"https://www.ufc.com/athlete/f{i}")
            ok += 1
        except FetchError:
            refused += 1
    assert ok > 0 and refused > 0
    assert clock.now - start <= 540 + 25
