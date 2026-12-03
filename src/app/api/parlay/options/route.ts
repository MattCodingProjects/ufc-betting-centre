import { jsonOk, withErrorHandling } from "@/lib/api";
import { getDb } from "@/lib/db";
import { EVENT_IS_CURRENT, currentEventsOrderSql, eventIsCurrentSql } from "@/lib/eventDates";
import type { OddsSource } from "@/lib/odds";
import {
  dedupeMarkets,
  inversePick,
  parsePick,
  scheduledRoundsSql,
  selectionKey,
  titleBoutSql,
  type FightSides,
  type ParlayFight,
  type ParlayMarket,
  type ParlayPrice,
} from "@/lib/parlay";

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
  scheduled_rounds: number;
  title_bout: number;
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

interface PriceRow {
  fight_id: number;
  selection: string;
  odds_decimal: number;
  source: OddsSource;
  book: string | null;
  captured_at: string;
}

function toIso(sqliteUtc: string): string {
  return sqliteUtc.includes("T") ? sqliteUtc : sqliteUtc.replace(" ", "T") + "Z";
}

/**
 * GET /api/parlay/options
 *
 * Fights of current events with the markets a parlay leg can be built
 * from: both moneyline sides (when the AI has a win probability), Claude's
 * recommended bets and the inverse of single-condition rounds and distance
 * picks (never of combined or method picks). Each market carries
 * its odds selection key and the latest recorded price for it (latest by
 * captured_at, then id). Each fight carries `scheduledRounds` (5 for
 * title bouts and main events, else 3) and `titleBout` for the slip's
 * conflict check.
 * A market that backs the same bet as another (Claude recommending the
 * AI's moneyline side, or two picks that parse the same) is listed once:
 * the one with a price and a model probability, else the first.
 * Fights without markets are left out.
 */
async function getParlayOptions() {
  const db = getDb();

  const fights = db
    .prepare(
      `SELECT
        f.id as fight_id, f.event_id, f.weight_class,
        f.card_position, f.bout_order,
        ${scheduledRoundsSql("f")} as scheduled_rounds,
        ${titleBoutSql("f")} as title_bout,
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

  const prices = db
    .prepare(
      `SELECT fight_id, selection, odds_decimal, source, book, captured_at
       FROM (
         SELECT o.*, ROW_NUMBER() OVER (
           PARTITION BY o.fight_id, o.selection ORDER BY o.captured_at DESC, o.id DESC
         ) AS rn
         FROM odds_snapshots o
         WHERE o.fight_id IN (
           SELECT id FROM fights WHERE event_id IN (
             SELECT id FROM events WHERE ${eventIsCurrentSql("date")}
           )
         )
       )
       WHERE rn = 1`
    )
    .all() as PriceRow[];

  const priceByKey = new Map<string, ParlayPrice>();
  for (const p of prices) {
    priceByKey.set(`${p.fight_id}|${p.selection}`, {
      decimal: p.odds_decimal,
      source: p.source,
      book: p.book,
      capturedAt: toIso(p.captured_at),
    });
  }

  const recBetsByFight = new Map<number, RecBetRow[]>();
  for (const bet of recBets) {
    if (!recBetsByFight.has(bet.fight_id)) recBetsByFight.set(bet.fight_id, []);
    recBetsByFight.get(bet.fight_id)!.push(bet);
  }

  const result = fights.map((f): ParlayFight => {
    const sides: FightSides = {
      fighterAId: f.fighter_a_id,
      fighterAName: f.fighter_a_name,
      fighterBId: f.fighter_b_id,
      fighterBName: f.fighter_b_name,
      scheduledRounds: f.scheduled_rounds,
      titleBout: f.title_bout === 1,
    };
    const markets: ParlayMarket[] = [];

    function push(m: Omit<ParlayMarket, "selection" | "fighterId" | "price">) {
      const selection = selectionKey({ marketId: m.id, label: m.label });
      const pick = parsePick({ marketId: m.id, label: m.label }, sides);
      markets.push({
        ...m,
        selection,
        fighterId: pick && (pick.kind === "moneyline" || pick.kind === "method") ? pick.fighterId : null,
        price: priceByKey.get(`${f.fight_id}|${selection}`) ?? null,
      });
    }

    // Moneyline (one per fighter, only if AI prediction exists)
    if (f.fighter_a_prob !== null) {
      push({
        id: `ml-${f.fighter_a_id}`,
        category: "MONEYLINE",
        label: `${f.fighter_a_name} to win`,
        confidence: f.fighter_a_prob,
        source: "AI win probability",
      });
    }
    if (f.fighter_b_prob !== null) {
      push({
        id: `ml-${f.fighter_b_id}`,
        category: "MONEYLINE",
        label: `${f.fighter_b_name} to win`,
        confidence: f.fighter_b_prob,
        source: "AI win probability",
      });
    }

    // Recommended bets (moneyline, method, rounds, parlay)
    const bets = recBetsByFight.get(f.fight_id) ?? [];
    for (const bet of bets) {
      push({
        id: `rec-${bet.id}`,
        category: bet.bet_type.toUpperCase(),
        label: bet.pick,
        confidence: bet.confidence,
        source: "Claude recommendation",
      });

      // Only single-condition picks have a complement priced at 1 - conf;
      // combined ("X ML + Over 1.5 rounds") and method picks get no inverse.
      const parsed = parsePick({ label: bet.pick }, sides);
      const invertible = parsed !== null && (parsed.kind === "rounds" || parsed.kind === "distance");
      const inverse = invertible ? inversePick(bet.pick) : null;
      if (inverse) {
        push({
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
      fighterAId: f.fighter_a_id,
      fighterAName: f.fighter_a_name,
      fighterBId: f.fighter_b_id,
      fighterBName: f.fighter_b_name,
      weightClass: f.weight_class,
      cardPosition: f.card_position,
      boutOrder: f.bout_order,
      scheduledRounds: f.scheduled_rounds,
      titleBout: f.title_bout === 1,
      // Claude often recommends the AI's own moneyline ("X to win"): list
      // each bet once, keeping the priced market with a model probability.
      markets: dedupeMarkets(markets, sides),
    };
  });

  // Drop fights with no markets (no predictions yet)
  const filtered = result.filter((r) => r.markets.length > 0);

  return jsonOk(filtered);
}

export const GET = withErrorHandling("GET /api/parlay/options", getParlayOptions);
