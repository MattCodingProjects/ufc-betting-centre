import os

DB_PATH = os.path.join(os.path.dirname(__file__), "..", "database", "ufc.db")

SCRAPE_DELAY = 2  # seconds between requests

CRITICS = [
    {"name": "Ariel Helwani", "x_handle": "araborteaux"},
    {"name": "Brett Okamoto", "x_handle": "bokaborteaux"},
    {"name": "Luke Thomas", "x_handle": "lthomasnews"},
    {"name": "Dan Hardy", "x_handle": "danhardy"},
    {"name": "Chael Sonnen", "x_handle": "chaelsonnen"},
    {"name": "Robin Black", "x_handle": "robinblackmma"},
    {"name": "Jack Slack", "x_handle": "jackslackmma"},
    {"name": "Michael Bisping", "x_handle": "bisaborteaux"},
    {"name": "Daniel Cormier", "x_handle": "dc_mma"},
    {"name": "Teddy Atlas", "x_handle": "taborteaux"},
    {"name": "MMAJunkie", "x_handle": "mmajunkie"},
]

UFC_EVENTS_URL = "https://www.ufc.com/events"
SHERDOG_BASE_URL = "https://www.sherdog.com"
TAPOLOGY_BASE_URL = "https://www.tapology.com"
