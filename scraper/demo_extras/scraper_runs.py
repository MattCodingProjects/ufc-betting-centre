"""Demo scraper run history (origin 'demo'), timed relative to now.

Latest run per scraper: events success 2h ago, fighters partial 26h ago,
social success 3h ago, critics failed 5h ago, analyze skipped 2h ago. Each
scraper also gets an older success row a day or so before its latest run.
Rows are inserted oldest first so ids follow finished_at.
"""

from datetime import timedelta

from demo_extras import sqlite_utc

SEED_OFFSET = 3

# scraper, status, hours ago, (min, max) run seconds, message
LATEST = [
    ("events", "success", 2, (25, 70), None),
    ("fighters", "partial", 26, (300, 900), "3 fighter pages failed (HTTP 404)"),
    ("social", "success", 3, (40, 150), None),
    ("critics", "failed", 5, (4, 20), "betmma: HTTP 503"),
    ("analyze", "skipped", 2, (0, 1), "ANTHROPIC_API_KEY not set"),
]
DURATIONS = {name: secs for name, _, _, secs, _ in LATEST}


def _counts(rng, scraper, status):
    c = {"inserted": 0, "updated": 0, "unchanged": 0, "skipped": 0, "failed": 0}
    if scraper == "events":
        c.update(inserted=rng.randint(0, 2), updated=rng.randint(2, 8), unchanged=rng.randint(30, 45))
    elif scraper == "fighters":
        c.update(updated=rng.randint(10, 24), unchanged=rng.randint(40, 60))
        if status == "partial":
            c["failed"] = 3
    elif scraper == "social":
        c.update(inserted=rng.randint(6, 24), skipped=rng.randint(0, 5))
    elif scraper == "critics":
        if status == "failed":
            c["failed"] = 1
        else:
            c.update(inserted=rng.randint(10, 40), unchanged=rng.randint(0, 12))
    elif scraper == "analyze":
        if status == "skipped":
            c["skipped"] = rng.randint(18, 30)
        else:
            c.update(inserted=rng.randint(8, 22), unchanged=rng.randint(0, 6))
    return c


def apply(db, ctx):
    rng = ctx.rng
    rows = []
    for scraper, status, hours, _, message in LATEST:
        older = timedelta(hours=hours + rng.randint(22, 30), minutes=rng.randint(0, 59))
        rows.append((ctx.now - older, scraper, "success", None))
        rows.append((ctx.now - timedelta(hours=hours), scraper, status, message))
    rows.sort(key=lambda r: (r[0], r[1]))
    for finished, scraper, status, message in rows:
        lo, hi = DURATIONS[scraper]
        if status == "success" and scraper == "critics":
            lo, hi = 60, 240
        elif status == "success" and scraper == "analyze":
            lo, hi = 90, 400
        started = finished - timedelta(seconds=rng.randint(lo, hi))
        c = _counts(rng, scraper, status)
        db.execute(
            """INSERT INTO scraper_runs (scraper, origin, status, started_at, finished_at,
               inserted, updated, unchanged, skipped, failed, message)
               VALUES (?, 'demo', ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (scraper, status, sqlite_utc(started), sqlite_utc(finished), c["inserted"],
             c["updated"], c["unchanged"], c["skipped"], c["failed"], message),
        )
    return {"scraper_runs": len(rows)}


def remove(db, fight_ids):
    return {"scraper_runs": db.execute("DELETE FROM scraper_runs WHERE origin = 'demo'").rowcount}
