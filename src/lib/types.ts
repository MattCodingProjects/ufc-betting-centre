export interface Event {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  card_status: string;
  /** UFC.com event page URL (migration 0001); null for demo or older rows. */
  source_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface Fighter {
  id: number;
  name: string;
  nickname: string | null;
  record_wins: number;
  record_losses: number;
  record_draws: number;
  height: string | null;
  reach: string | null;
  stance: string | null;
  weight_class: string | null;
  dob: string | null;
  team: string | null;
  sig_strikes_per_min: number | null;
  striking_accuracy: number | null;
  strikes_absorbed_per_min: number | null;
  takedown_avg: number | null;
  takedown_accuracy: number | null;
  takedown_defense: number | null;
  submission_avg: number | null;
  photo_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface Fight {
  id: number;
  event_id: number;
  fighter_a_id: number;
  fighter_b_id: number;
  weight_class: string;
  card_position: "main" | "prelim";
  bout_order: number;
  winner_id: number | null;
  /** Result columns (migration 0004); null until the fight has a result. */
  result_method: FightResultMethod | null;
  result_round: number | null;
  /** m:ss within result_round. */
  result_time: string | null;
  result_detail: string | null;
  created_at: string;
  updated_at: string;
}

export type FightResultMethod =
  | "KO/TKO"
  | "Submission"
  | "Decision"
  | "DQ"
  | "Draw"
  | "No Contest";

export interface FightWithFighters extends Fight {
  fighter_a: Fighter;
  fighter_b: Fighter;
  prediction?: Prediction;
  recommended_bets?: RecommendedBet[];
}

export interface Prediction {
  id: number;
  fight_id: number;
  source_type: "ai" | "critic";
  source_name: string;
  picked_fighter_id: number;
  confidence: number;
  method_of_victory: string | null;
  reasoning: string | null;
  /** Decimal price quoted with a critic pick (migration 0003), when known. */
  odds_decimal: number | null;
  created_at: string;
}

export interface RecommendedBet {
  id: number;
  fight_id: number;
  bet_type: "moneyline" | "method" | "rounds" | "parlay";
  pick: string;
  reasoning: string;
  confidence: number;
  created_at: string;
}

export interface SocialPost {
  id: number;
  fight_id: number;
  platform: "x" | "reddit";
  author: string;
  content: string;
  url: string;
  posted_at: string;
  fetched_at: string;
}

/** One scraper run (migration 0002, table scraper_runs). */
export interface ScraperRun {
  id: number;
  /** events | fighters | social | critics | analyze */
  scraper: string;
  /** script | refresh | demo */
  origin: string;
  status: "success" | "partial" | "failed" | "skipped";
  started_at: string;
  finished_at: string;
  inserted: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
  message: string | null;
}

/** One captured price (migration 0003, table odds_snapshots). */
export interface OddsSnapshot {
  id: number;
  fight_id: number;
  market: "moneyline" | "method" | "rounds" | "other";
  /** 'ml:<fighter_id>' or 'bet:<normalized pick text>'. */
  selection: string;
  fighter_id: number | null;
  label: string;
  odds_decimal: number;
  source: "manual" | "betmma" | "demo";
  book: string | null;
  captured_at: string;
}

/** Applied migration (table schema_migrations). */
export interface SchemaMigration {
  id: string;
  applied_at: string;
}
