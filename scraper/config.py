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

# scrape_fighters.py re-checks a fighter that was checked but has no stats at
# all (a 404 or an empty page) once this many days have passed since the last
# check. This heals fighters marked checked under a wrong slug (e.g. the old
# 'jan-bachowicz' for Jan Blachowicz before the diacritics fix) and debutants
# whose UFC.com page appears later. 0 re-checks them on every run (useful once
# for an immediate one-off pass).
FIGHTER_RECHECK_DAYS = int(os.environ.get("FIGHTER_RECHECK_DAYS", "7"))

# scrape_fighters.py re-fetches a next-event fighter whose stats were last
# fetched more than this many days ago, so records and rates stay current
# through fight week. 0 re-fetches every next-event fighter on every run.
FIGHTER_STATS_MAX_AGE_DAYS = int(os.environ.get("FIGHTER_STATS_MAX_AGE_DAYS", "14"))

# User-Agent sent to Reddit (scrape_social.py). Reddit asks API clients for a
# unique, descriptive one in the form
#   <platform>:<app id>:<version> (by /u/<reddit username>)
# and throttles or blocks generic ones. Set REDDIT_USER_AGENT to your own,
# with your Reddit username in place of the placeholder below.
REDDIT_USER_AGENT_DEFAULT = "script:ufc-betting-centre:v1.0 (by /u/your_reddit_username)"
REDDIT_USER_AGENT = os.environ.get("REDDIT_USER_AGENT", "").strip() or REDDIT_USER_AGENT_DEFAULT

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
