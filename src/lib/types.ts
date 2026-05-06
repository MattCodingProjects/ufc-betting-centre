export interface Event {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  card_status: string;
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
  created_at: string;
  updated_at: string;
}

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
