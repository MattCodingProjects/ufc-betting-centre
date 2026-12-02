import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { EVENT_IS_CURRENT, currentEventsOrderSql, eventIsCurrentSql } from "@/lib/eventDates";

interface FightRow {
  fight_id: number;
  event_id: number;
  event_name: string;
  event_date: string;
  fighter_a_id: number;
  fighter_a_name: string;
  fighter_b_id: number;
  fighter_b_name: string;
  weight_class: string;
  card_position: string;
  bout_order: number;
  fighter_a_prob: number | null;
  fighter_b_prob: number | null;
}

interface RecBetRow {
  id: number;
  fight_id: number;
  bet_type: string;
  pick: string;
  confidence: number;
  reasoning: string;
}

function inversePick(pick: string): string | null {
  const lower = pick.toLowerCase();

  // "Fight does not go the distance" / "doesn't go the distance" → "Fight goes the distance"
  if (/(does not|doesn'?t|won'?t|will not) (go|reach) the distance/i.test(pick)) {
    return "Fight goes the distance";
  }
  // "Fight goes the distance" / "Goes to decision" → inverse
  if (/(goes? (to|the) (distance|decision)|fight goes the distance)/i.test(pick)) {
    return "Fight does NOT go the distance";
  }

  // "Over N.5 rounds" → "Under N.5 rounds" and vice versa
  const overMatch = pick.match(/^over\s+([\d.]+)(\s+rounds?)?$/i);
  if (overMatch) {
    return `Under ${overMatch[1]}${overMatch[2] ?? ""}`;
  }
  const underMatch = pick.match(/^under\s+([\d.]+)(\s+rounds?)?$/i);
  if (underMatch) {
    return `Over ${underMatch[1]}${underMatch[2] ?? ""}`;
  }

  // Inline "Over N.5" / "Under N.5" embedded in longer text
  const overInline = pick.match(/\bover\s+([\d.]+)\b/i);
  if (overInline && !pick.match(/under/i)) {
    return pick.replace(/\bover\s+([\d.]+)\b/i, `Under ${overInline[1]}`);
  }
  const underInline = pick.match(/\bunder\s+([\d.]+)\b/i);
  if (underInline && !pick.match(/over/i)) {
    return pick.replace(/\bunder\s+([\d.]+)\b/i, `Over ${underInline[1]}`);
  }

  // Generic Yes/No
  if (/^yes$/i.test(lower.trim())) return "No";
  if (/^no$/i.test(lower.trim())) return "Yes";

  return null;
}

export async function GET() {
  const db = getDb();

  const fights = db
    .prepare(
      `SELECT
        f.id as fight_id, f.event_id, f.weight_class,
        f.card_position, f.bout_order,
        e.name as event_name, e.date as event_date,
        fa.id as fighter_a_id, fa.name as fighter_a_name,
        fb.id as fighter_b_id, fb.name as fighter_b_name,
        (SELECT confidence FROM predictions
         WHERE fight_id = f.id AND source_type = 'ai' AND picked_fighter_id = f.fighter_a_id LIMIT 1)
         as fighter_a_prob,
        (SELECT confidence FROM predictions
         WHERE fight_id = f.id AND source_type = 'ai' AND picked_fighter_id = f.fighter_b_id LIMIT 1)
         as fighter_b_prob
       FROM fights f
       JOIN events e ON f.event_id = e.id
       JOIN fighters fa ON f.fighter_a_id = fa.id
       JOIN fighters fb ON f.fighter_b_id = fb.id
       WHERE ${EVENT_IS_CURRENT}
       ORDER BY ${currentEventsOrderSql()}, f.bout_order DESC`
    )
    .all() as FightRow[];

  const recBets = db
    .prepare(
      `SELECT id, fight_id, bet_type, pick, confidence, reasoning
       FROM recommended_bets
       WHERE fight_id IN (
         SELECT id FROM fights WHERE event_id IN (
           SELECT id FROM events WHERE ${eventIsCurrentSql("date")}
         )
       )`
    )
    .all() as RecBetRow[];

  const recBetsByFight = new Map<number, RecBetRow[]>();
  for (const bet of recBets) {
    if (!recBetsByFight.has(bet.fight_id)) recBetsByFight.set(bet.fight_id, []);
    recBetsByFight.get(bet.fight_id)!.push(bet);
  }

  const result = fights.map((f) => {
    const markets: {
      id: string;
      category: string;
      label: string;
      confidence: number;
      source: string;
    }[] = [];

    // Moneyline (one per fighter, only if AI prediction exists)
    if (f.fighter_a_prob !== null) {
      markets.push({
        id: `ml-${f.fighter_a_id}`,
        category: "MONEYLINE",
        label: `${f.fighter_a_name} to win`,
        confidence: f.fighter_a_prob,
        source: "AI win probability",
      });
    }
    if (f.fighter_b_prob !== null) {
      markets.push({
        id: `ml-${f.fighter_b_id}`,
        category: "MONEYLINE",
        label: `${f.fighter_b_name} to win`,
        confidence: f.fighter_b_prob,
        source: "AI win probability",
      });
    }

    // Recommended bets (method, rounds, parlay)
    const bets = recBetsByFight.get(f.fight_id) ?? [];
    for (const bet of bets) {
      markets.push({
        id: `rec-${bet.id}`,
        category: bet.bet_type.toUpperCase(),
        label: bet.pick,
        confidence: bet.confidence,
        source: "Claude recommendation",
      });

      const inverse = inversePick(bet.pick);
      if (inverse) {
        markets.push({
          id: `rec-${bet.id}-inv`,
          category: bet.bet_type.toUpperCase(),
          label: inverse,
          confidence: Math.max(0.01, Math.min(0.99, 1 - bet.confidence)),
          source: "Inverse of Claude recommendation",
        });
      }
    }

    return {
      fightId: f.fight_id,
      eventId: f.event_id,
      eventName: f.event_name,
      eventDate: f.event_date,
      fighterAName: f.fighter_a_name,
      fighterBName: f.fighter_b_name,
      weightClass: f.weight_class,
      cardPosition: f.card_position,
      boutOrder: f.bout_order,
      markets,
    };
  });

  // Drop fights with no markets (no predictions yet)
  const filtered = result.filter((r) => r.markets.length > 0);

  return NextResponse.json(filtered);
}
