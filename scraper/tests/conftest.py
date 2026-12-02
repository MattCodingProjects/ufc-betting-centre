"""Shared pytest fixtures. Everything runs offline against temp SQLite files."""

import json
import os
import sys
from datetime import date, timedelta
from pathlib import Path

import pytest

SCRAPER_DIR = Path(__file__).resolve().parent.parent
FIXTURES = Path(__file__).resolve().parent / "fixtures"

if str(SCRAPER_DIR) not in sys.path:
    sys.path.insert(0, str(SCRAPER_DIR))

# Never let a test touch database/ufc.db, sleep, or retry for long.
os.environ.setdefault("SCRAPE_DELAY", "0")
# RunStats.finish() records runs in scraper_runs; never from tests unless a
# test opts in (monkeypatch.setenv("UFC_RECORD_RUNS", "1") with a temp DB).
os.environ["UFC_RECORD_RUNS"] = "0"
os.environ.pop("UFC_RUN_ORIGIN", None)

from common import get_db  # noqa: E402
from http_client import FetchError  # noqa: E402


def load_fixture(name):
    return (FIXTURES / name).read_text(encoding="utf-8")


@pytest.fixture
def fixture_text():
    return load_fixture


@pytest.fixture
def db_path(tmp_path, monkeypatch):
    path = tmp_path / "test.db"
    monkeypatch.setenv("UFC_DB_PATH", str(path))
    import config

    monkeypatch.setattr(config, "DB_PATH", str(path))
    return path


@pytest.fixture
def db(db_path):
    conn = get_db(str(db_path))
    yield conn
    conn.close()


class FakeClient:
    """Stands in for http_client.HttpClient: maps URL -> body or exception."""

    def __init__(self, routes=None):
        self.routes = dict(routes or {})
        self.calls = []

    def _lookup(self, url, params):
        self.calls.append((url, params))
        key = url
        if key not in self.routes and params and "q" in params:
            key = (url, params["q"])
        if key not in self.routes:
            raise FetchError(url, "HTTP 404 (no fake route)", status_code=404)
        value = self.routes[key]
        if callable(value):
            value = value(url, params)
        if isinstance(value, Exception):
            raise value
        return value

    def get_text(self, url, params=None, headers=None, timeout=None):
        return self._lookup(url, params)

    def get_json(self, url, params=None, headers=None, timeout=None):
        value = self._lookup(url, params)
        return json.loads(value) if isinstance(value, str) else value


@pytest.fixture
def fake_client():
    return FakeClient


def days_from_today(n):
    return (date.today() + timedelta(days=n)).isoformat()


def add_event(db, name, days=7, location="Test City"):
    return db.execute(
        "INSERT INTO events (name, date, location) VALUES (?, ?, ?)",
        (name, days_from_today(days), location),
    ).lastrowid


def add_fight(db, event_id, name_a, name_b, bout_order, weight_class="Lightweight"):
    ids = []
    for name in (name_a, name_b):
        db.execute("INSERT OR IGNORE INTO fighters (name) VALUES (?)", (name,))
        ids.append(db.execute("SELECT id FROM fighters WHERE name = ?", (name,)).fetchone()[0])
    return db.execute(
        """INSERT INTO fights (event_id, fighter_a_id, fighter_b_id, weight_class,
                               card_position, bout_order) VALUES (?, ?, ?, ?, 'main', ?)""",
        (event_id, ids[0], ids[1], weight_class, bout_order),
    ).lastrowid
