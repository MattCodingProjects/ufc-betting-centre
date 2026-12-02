-- How a fight ended, next to the existing fights.winner_id.
ALTER TABLE fights ADD COLUMN result_method TEXT;   -- KO/TKO | Submission | Decision | DQ | Draw | No Contest
ALTER TABLE fights ADD COLUMN result_round INTEGER;
ALTER TABLE fights ADD COLUMN result_time TEXT;     -- m:ss within the round
ALTER TABLE fights ADD COLUMN result_detail TEXT;
CREATE INDEX IF NOT EXISTS idx_events_date ON events(date);
