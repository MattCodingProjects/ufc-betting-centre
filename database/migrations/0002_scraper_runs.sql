-- One row per scraper run, written when a run finishes (data freshness).
CREATE TABLE IF NOT EXISTS scraper_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scraper TEXT NOT NULL,                       -- events | fighters | social | critics | analyze
  origin TEXT NOT NULL DEFAULT 'script',       -- script | refresh | schedule | demo
  status TEXT NOT NULL CHECK (status IN ('success','partial','failed','skipped')),
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL DEFAULT (datetime('now')),
  inserted INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0,
  unchanged INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  message TEXT
);
CREATE INDEX IF NOT EXISTS idx_scraper_runs_scraper ON scraper_runs(scraper, id);
