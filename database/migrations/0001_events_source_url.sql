-- events.source_url: the UFC.com event page URL, a stable key when UFC
-- renames a Fight Night after its main event changes (scrape_events.py).
-- Absorbs the former common.ensure_columns; the runner skips the ALTER when
-- the column already exists.
ALTER TABLE events ADD COLUMN source_url TEXT;
