"""Shared HTTP layer for the scrapers.

One requests.Session per scraper process with:
  * a realistic browser User-Agent (overridable per client),
  * a (connect, read) timeout on every request,
  * retry with exponential backoff on 429, 5xx, timeouts, connection errors
    and truncated or undecodable bodies, honouring a Retry-After header when
    the server sends one,
  * a politeness delay: at least `delay` seconds between two requests,
  * a per-host circuit breaker: after `breaker_threshold` requests in a row
    to one host have failed for good (network errors or 429/5xx after all
    retries), further requests to that host fail at once, so a dead site
    cannot push a scraper past the refresh route's 10 minute step timeout,
  * logging of every request, retry and failure.

Callers get a requests.Response for 2xx answers and a FetchError otherwise.
"""

import email.utils
import logging
import random
import time
from datetime import datetime, timezone
from urllib.parse import urlsplit

import requests

import config

log = logging.getLogger("scraper.http")

BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}

RETRY_STATUSES = frozenset({429, 500, 502, 503, 504})

# Transport failures worth retrying: no answer, a slow answer, a connection
# dropped part way through the body (ChunkedEncodingError) or a garbled
# compressed body (ContentDecodingError, usually a truncated gzip stream).
RETRY_EXCEPTIONS = (
    requests.ConnectionError,
    requests.Timeout,
    requests.exceptions.ChunkedEncodingError,
    requests.exceptions.ContentDecodingError,
)


class FetchError(Exception):
    """A request failed for good (after retries, or with a non-retryable status)."""

    def __init__(self, url, message, status_code=None):
        super().__init__(f"{message} ({url})")
        self.url = url
        self.status_code = status_code


def parse_retry_after(value, now=None):
    """Return the delay in seconds a Retry-After header asks for, or None.

    Accepts both forms from RFC 9110: delta-seconds ("120") and an HTTP-date.
    """
    if value is None:
        return None
    value = str(value).strip()
    if not value:
        return None
    if value.isdigit():
        return float(value)
    try:
        when = email.utils.parsedate_to_datetime(value)
    except (TypeError, ValueError, IndexError):
        return None
    if when is None:
        return None
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    now = now or datetime.now(timezone.utc)
    return max(0.0, (when - now).total_seconds())


class HttpClient:
    def __init__(
        self,
        headers=None,
        delay=None,
        timeout=None,
        max_retries=None,
        backoff_base=1.0,
        backoff_max=60.0,
        breaker_threshold=3,
        session=None,
        sleep=time.sleep,
        clock=time.monotonic,
    ):
        self.session = session or requests.Session()
        self.session.headers.update(BROWSER_HEADERS)
        if headers:
            self.session.headers.update(headers)
        self.delay = config.SCRAPE_DELAY if delay is None else delay
        self.timeout = timeout or (config.HTTP_CONNECT_TIMEOUT, config.HTTP_READ_TIMEOUT)
        self.max_retries = config.HTTP_MAX_RETRIES if max_retries is None else max_retries
        self.backoff_base = backoff_base
        self.backoff_max = backoff_max
        self._sleep = sleep
        self._clock = clock
        self._last_request = None
        self.request_count = 0
        self.breaker_threshold = breaker_threshold
        self._host_failures = {}

    # -- internals ---------------------------------------------------------

    def _wait_politely(self):
        if self._last_request is None or self.delay <= 0:
            return
        remaining = self.delay - (self._clock() - self._last_request)
        if remaining > 0:
            self._sleep(remaining)

    def _backoff(self, attempt, retry_after=None):
        if retry_after is not None:
            return min(retry_after, self.backoff_max)
        base = self.backoff_base * (2 ** attempt)
        # Small jitter so parallel runs do not retry in lockstep.
        return min(base + random.uniform(0, self.backoff_base / 2), self.backoff_max)

    # -- public API --------------------------------------------------------

    def get(self, url, params=None, headers=None, timeout=None):
        """GET a URL. Returns the Response on 2xx, raises FetchError otherwise."""
        host = urlsplit(url).netloc
        if self.breaker_threshold and self._host_failures.get(host, 0) >= self.breaker_threshold:
            raise FetchError(url, f"circuit open for {host} after repeated failures")
        try:
            resp = self._get_with_retries(url, params, headers, timeout)
        except FetchError as e:
            if e.status_code is None or e.status_code in RETRY_STATUSES:
                self._host_failures[host] = self._host_failures.get(host, 0) + 1
                if self._host_failures[host] == self.breaker_threshold:
                    log.error("%s failed %d times in a row; skipping it for the rest of this run",
                              host, self.breaker_threshold)
            raise
        self._host_failures[host] = 0
        return resp

    def _get_with_retries(self, url, params, headers, timeout):
        attempts = self.max_retries + 1
        last_error = None
        for attempt in range(attempts):
            self._wait_politely()
            self._last_request = self._clock()
            self.request_count += 1
            try:
                resp = self.session.get(
                    url, params=params, headers=headers, timeout=timeout or self.timeout
                )
            except RETRY_EXCEPTIONS as e:
                last_error = FetchError(url, f"{type(e).__name__}: {e}")
                if attempt + 1 < attempts:
                    wait = self._backoff(attempt)
                    log.warning(
                        "GET %s failed (%s), retry %d/%d in %.1fs",
                        url, type(e).__name__, attempt + 1, self.max_retries, wait,
                    )
                    self._sleep(wait)
                    continue
                break
            except requests.RequestException as e:
                raise FetchError(url, f"{type(e).__name__}: {e}") from e

            status = resp.status_code
            if status in RETRY_STATUSES:
                last_error = FetchError(url, f"HTTP {status}", status_code=status)
                if attempt + 1 < attempts:
                    retry_after = parse_retry_after(resp.headers.get("Retry-After"))
                    wait = self._backoff(attempt, retry_after)
                    log.warning(
                        "GET %s -> HTTP %d, retry %d/%d in %.1fs",
                        url, status, attempt + 1, self.max_retries, wait,
                    )
                    self._sleep(wait)
                    continue
                break
            if status >= 400:
                log.debug("GET %s -> HTTP %d", url, status)
                raise FetchError(url, f"HTTP {status}", status_code=status)

            log.debug("GET %s -> HTTP %d (%d bytes)", url, status, len(resp.content))
            return resp

        log.error("GET %s gave up after %d attempt(s): %s", url, attempts, last_error)
        raise last_error

    def get_text(self, url, **kwargs):
        return self.get(url, **kwargs).text

    def get_json(self, url, **kwargs):
        resp = self.get(url, **kwargs)
        try:
            return resp.json()
        except ValueError as e:
            raise FetchError(url, f"invalid JSON: {e}", status_code=resp.status_code) from e
