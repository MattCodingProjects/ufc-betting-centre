-- Odds snapshots (manual entry, BetMMA handicapper prices, demo seed).
-- selection: 'ml:<fighter_id>' or 'bet:<normalized pick text>'.
CREATE TABLE IF NOT EXISTS odds_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fight_id INTEGER NOT NULL REFERENCES fights(id),
  market TEXT NOT NULL CHECK (market IN ('moneyline','method','rounds','other')),
  selection TEXT NOT NULL,
  fighter_id INTEGER REFERENCES fighters(id),
  label TEXT NOT NULL,
  odds_decimal REAL NOT NULL CHECK (odds_decimal > 1.0 AND odds_decimal <= 1001),
  source TEXT NOT NULL CHECK (source IN ('manual','betmma','demo')),
  book TEXT,
  captured_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_odds_fight_sel ON odds_snapshots(fight_id, selection, captured_at);
-- Price a critic quoted with the pick (BetMMA handicappers), when known.
ALTER TABLE predictions ADD COLUMN odds_decimal REAL;
CREATE INDEX IF NOT EXISTS idx_predictions_source ON predictions(source_type, source_name);
