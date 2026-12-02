import os

# SQLite database the dashboard reads. Override with UFC_DB_PATH (tests point
# this at a temporary file so the real database is never touched).
DB_PATH = os.environ.get(
    "UFC_DB_PATH",
    os.path.join(os.path.dirname(__file__), "..", "database", "ufc.db"),
)
SCHEMA_PATH = os.path.join(os.path.dirname(__file__), "..", "database", "schema.sql")

# Minimum seconds between two HTTP requests made by one scraper process
# (politeness delay, enforced centrally by http_client.HttpClient).
SCRAPE_DELAY = float(os.environ.get("SCRAPE_DELAY", "1"))

# Per-request timeouts in seconds: (connect, read).
HTTP_CONNECT_TIMEOUT = float(os.environ.get("HTTP_CONNECT_TIMEOUT", "10"))
HTTP_READ_TIMEOUT = float(os.environ.get("HTTP_READ_TIMEOUT", "25"))

# Retries for 429/5xx/connection errors (attempts = HTTP_MAX_RETRIES + 1).
HTTP_MAX_RETRIES = int(os.environ.get("HTTP_MAX_RETRIES", "3"))

# Run deadlines in seconds. The refresh API route kills each scraper step
# after 600 s; stopping a little earlier lets a step finish cleanly with what
# it has instead of being killed. 0 disables a deadline.
#   SCRAPER_RUN_DEADLINE: counted from HttpClient creation; afterwards no new
#     request is made and retry waits never cross it.
#   AI_RUN_DEADLINE: bounds the whole analyze.py run (asyncio.timeout).
SCRAPER_RUN_DEADLINE = float(os.environ.get("SCRAPER_RUN_DEADLINE", "540"))
AI_RUN_DEADLINE = float(os.environ.get("AI_RUN_DEADLINE", "540"))

# Reference list of critics. Not read by any scraper today: critic picks come
# from BetMMA handicappers and MMA Junkie staff (see scrape_critics.py). The
# previous x_handle values were unverified placeholders and were removed; add
# real handles only after checking them by hand.
CRITICS = [
    {"name": "Ariel Helwani"},
    {"name": "Brett Okamoto"},
    {"name": "Luke Thomas"},
    {"name": "Dan Hardy"},
    {"name": "Chael Sonnen"},
    {"name": "Robin Black"},
    {"name": "Jack Slack"},
    {"name": "Michael Bisping"},
    {"name": "Daniel Cormier"},
    {"name": "Teddy Atlas"},
    {"name": "MMAJunkie"},
]

UFC_BASE_URL = "https://www.ufc.com"
UFC_EVENTS_URL = "https://www.ufc.com/events"
SHERDOG_BASE_URL = "https://www.sherdog.com"
TAPOLOGY_BASE_URL = "https://www.tapology.com"
