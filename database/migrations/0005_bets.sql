-- Bet ledger: bets the user logged, one row per slip, and their legs.
-- kind: 'single' (one leg) or 'parlay' (two or more legs).
-- odds_decimal on bets is the combined price (product of the leg prices).
-- status is settled from the legs by GET /api/bets, or set by hand.
-- payout is the amount returned (stake included): stake * price when won,
-- the stake when void, 0 when lost, NULL while open.
CREATE TABLE IF NOT EXISTS bets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  placed_at TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL CHECK (kind IN ('single','parlay')),
  stake REAL NOT NULL CHECK (stake > 0),
  odds_decimal REAL NOT NULL CHECK (odds_decimal > 1.0),
  model_probability REAL CHECK (model_probability IS NULL OR (model_probability > 0 AND model_probability < 1)),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','won','lost','void')),
  settled_at TEXT,
  payout REAL CHECK (payout IS NULL OR payout >= 0),
  note TEXT,
  book TEXT
);
CREATE INDEX IF NOT EXISTS idx_bets_status ON bets(status, placed_at);
CREATE INDEX IF NOT EXISTS idx_bets_placed ON bets(placed_at, id);
-- selection: 'ml:<fighter_id>' or 'bet:<normalized pick text>' (as odds_snapshots).
-- status 'manual': the fight has a result the grader cannot read; the user marks it.
-- A fight referenced here is never pruned by the scraper (scrape_events.py).
CREATE TABLE IF NOT EXISTS bet_legs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bet_id INTEGER NOT NULL REFERENCES bets(id) ON DELETE CASCADE,
  fight_id INTEGER NOT NULL REFERENCES fights(id),
  market TEXT NOT NULL CHECK (market IN ('moneyline','method','rounds','other')),
  selection TEXT NOT NULL,
  label TEXT NOT NULL,
  odds_decimal REAL NOT NULL CHECK (odds_decimal >= 1.01 AND odds_decimal <= 1001),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','won','lost','void','manual'))
);
CREATE INDEX IF NOT EXISTS idx_bet_legs_bet ON bet_legs(bet_id, id);
CREATE INDEX IF NOT EXISTS idx_bet_legs_fight ON bet_legs(fight_id);
