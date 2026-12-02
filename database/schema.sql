CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  date TEXT NOT NULL,
  venue TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  card_status TEXT NOT NULL DEFAULT 'upcoming',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fighters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  nickname TEXT,
  record_wins INTEGER NOT NULL DEFAULT 0,
  record_losses INTEGER NOT NULL DEFAULT 0,
  record_draws INTEGER NOT NULL DEFAULT 0,
  height TEXT,
  reach TEXT,
  stance TEXT,
  weight_class TEXT,
  dob TEXT,
  team TEXT,
  sig_strikes_per_min REAL,
  striking_accuracy REAL,
  strikes_absorbed_per_min REAL,
  takedown_avg REAL,
  takedown_accuracy REAL,
  takedown_defense REAL,
  submission_avg REAL,
  photo_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fights (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id),
  fighter_a_id INTEGER NOT NULL REFERENCES fighters(id),
  fighter_b_id INTEGER NOT NULL REFERENCES fighters(id),
  weight_class TEXT NOT NULL DEFAULT '',
  card_position TEXT NOT NULL DEFAULT 'main',
  bout_order INTEGER NOT NULL DEFAULT 0,
  winner_id INTEGER REFERENCES fighters(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fight_id INTEGER NOT NULL REFERENCES fights(id),
  source_type TEXT NOT NULL CHECK(source_type IN ('ai', 'critic')),
  source_name TEXT NOT NULL,
  picked_fighter_id INTEGER NOT NULL REFERENCES fighters(id),
  confidence REAL NOT NULL DEFAULT 0.5,
  method_of_victory TEXT,
  reasoning TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recommended_bets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fight_id INTEGER NOT NULL REFERENCES fights(id),
  bet_type TEXT NOT NULL CHECK(bet_type IN ('moneyline', 'method', 'rounds', 'parlay')),
  pick TEXT NOT NULL,
  reasoning TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0.5,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS social_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fight_id INTEGER NOT NULL REFERENCES fights(id),
  platform TEXT NOT NULL CHECK(platform IN ('x', 'reddit')),
  author TEXT NOT NULL,
  content TEXT NOT NULL,
  url TEXT NOT NULL,
  posted_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_fights_event ON fights(event_id);
CREATE INDEX IF NOT EXISTS idx_predictions_fight ON predictions(fight_id);
CREATE INDEX IF NOT EXISTS idx_recommended_bets_fight ON recommended_bets(fight_id);
CREATE INDEX IF NOT EXISTS idx_social_posts_fight ON social_posts(fight_id);

-- Applied migrations (database/migrations/NNNN_slug.sql). This file is the
-- frozen baseline; schema changes go into a new migration file.
CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);
