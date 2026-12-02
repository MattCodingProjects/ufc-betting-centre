import os

DB_PATH = os.path.join(os.path.dirname(__file__), "..", "database", "ufc.db")

SCRAPE_DELAY = 1  # seconds between requests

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

UFC_EVENTS_URL = "https://www.ufc.com/events"
SHERDOG_BASE_URL = "https://www.sherdog.com"
TAPOLOGY_BASE_URL = "https://www.tapology.com"
