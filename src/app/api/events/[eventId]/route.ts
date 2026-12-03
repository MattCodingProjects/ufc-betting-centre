import { getDb } from "@/lib/db";
import { idParam, jsonError, jsonOk, withErrorHandling } from "@/lib/api";
import { AI_PICK_CTE } from "@/lib/accuracy";
import { eventIsPastSql } from "@/lib/eventDates";
import { assess, devigBlocker, type PriceQuote, type VigNote } from "@/lib/odds";

interface FightRow {
  id: number;
  fighter_a_id: number;
  fighter_b_id: number;
  winner_id: number | null;
  ai_pick_id: number | null;
  fighter_a_probability: number | null;
  fighter_b_probability: number | null;
  fighter_a_price: number | null;
  fighter_b_price: number | null;
  fighter_a_price_source: string | null;
  fighter_a_price_book: string | null;
  fighter_a_price_at: string | null;
  fighter_b_price_source: string | null;
  fighter_b_price_book: string | null;
  fighter_b_price_at: string | null;
  [column: string]: unknown;
}

/** Sizing for assess(): only the market view (fair probability, edge) is used here. */
const NO_SIZING = { bankroll: 0, kellyFraction: 0, maxStakePct: 0 };

function quoteOf(price: number | null, source: string | null, book: string | null, at: string | null): PriceQuote | null {
  return price === null ? null : { odds: price, source: source ?? "", book, capturedAt: at ?? "" };
}

/** Fair probability, de-vig flag, edge and EV of one side, through the shared odds maths. */
function sideValue(pModel: number | null, price: PriceQuote | null, opposing: PriceQuote | null) {
  const a = assess(pModel, price, NO_SIZING, opposing);
  return { fair: a ? a.pMarket : null, edge: a ? a.edge : null, ev: a ? a.ev : null };
}

/**
 * GET /api/events/[eventId]: the event, its fights (main event first) and a
 * results summary. Each fight carries the result columns (winner_id,
 * result_method, result_round, result_time, result_detail) and ai_pick_id,
 * the fighter the AI picked (one AI pick per fight, see src/lib/accuracy.ts).
 * `isPast` uses the same cutoff as /api/events and /api/events/archive;
 * aiCorrect / aiTotal count decided fights that have an AI pick.
 *
 * Value columns per side (x = a or b), all null when unknown:
 * - fighter_x_price: latest moneyline decimal price (odds_snapshots, newest
 *   captured_at, then highest id);
 * - fighter_x_fair: market fair probability, de-vigged only when devigBlocker()
 *   in src/lib/odds.ts allows it (both sides priced by the same source and
 *   book, captured within an hour, non-negative margin: `market_devigged`,
 *   else `market_vig_note` says why), else the raw implied probability; same
 *   rule as the fight page value panel. A side whose model beats the fair
 *   price but not the vig is measured against its implied probability;
 * - fighter_x_edge: AI model probability minus fighter_x_fair, never positive
 *   when fighter_x_ev is not positive;
 * - fighter_x_ev: expected profit per unit staked at fighter_x_price.
 */
async function getEvent(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const id = idParam((await params).eventId, "event id");
  if (!id.ok) return id.response;
  const eventId = id.value;
  const db = getDb();

  const event = db.prepare("SELECT * FROM events WHERE id = ?").get(eventId);
  if (!event) {
    return jsonError(404, "Event not found");
  }

  const { is_past } = db
    .prepare(`SELECT ${eventIsPastSql("date")} AS is_past FROM events WHERE id = ?`)
    .get(eventId) as { is_past: number | null };

  const fights = db
    .prepare(
      `WITH ${AI_PICK_CTE},
       latest_ml AS (
         SELECT fight_id, selection, odds_decimal, source, book, captured_at
         FROM (
           SELECT o.fight_id, o.selection, o.odds_decimal, o.source, o.book, o.captured_at,
                  ROW_NUMBER() OVER (
                    PARTITION BY o.fight_id, o.selection
                    ORDER BY o.captured_at DESC, o.id DESC
                  ) AS rn
           FROM odds_snapshots o
           JOIN fights ef ON ef.id = o.fight_id
           WHERE ef.event_id = ? AND o.selection LIKE 'ml:%'
         )
         WHERE rn = 1
       )
       SELECT f.*,
        fa.name as fighter_a_name, fa.record_wins as fighter_a_wins,
        fa.record_losses as fighter_a_losses, fa.record_draws as fighter_a_draws,
        fa.photo_url as fighter_a_photo,
        fb.name as fighter_b_name, fb.record_wins as fighter_b_wins,
        fb.record_losses as fighter_b_losses, fb.record_draws as fighter_b_draws,
        fb.photo_url as fighter_b_photo,
        (SELECT confidence FROM predictions WHERE fight_id = f.id AND source_type = 'ai' AND picked_fighter_id = f.fighter_a_id LIMIT 1) as fighter_a_probability,
        (SELECT confidence FROM predictions WHERE fight_id = f.id AND source_type = 'ai' AND picked_fighter_id = f.fighter_b_id LIMIT 1) as fighter_b_probability,
        ap.picked_fighter_id as ai_pick_id,
        mla.odds_decimal as fighter_a_price,
        mlb.odds_decimal as fighter_b_price,
        mla.source as fighter_a_price_source, mla.book as fighter_a_price_book, mla.captured_at as fighter_a_price_at,
        mlb.source as fighter_b_price_source, mlb.book as fighter_b_price_book, mlb.captured_at as fighter_b_price_at
       FROM fights f
       JOIN fighters fa ON f.fighter_a_id = fa.id
       JOIN fighters fb ON f.fighter_b_id = fb.id
       LEFT JOIN ai_pick ap ON ap.fight_id = f.id
       LEFT JOIN latest_ml mla ON mla.fight_id = f.id AND mla.selection = 'ml:' || f.fighter_a_id
       LEFT JOIN latest_ml mlb ON mlb.fight_id = f.id AND mlb.selection = 'ml:' || f.fighter_b_id
       WHERE f.event_id = ?
       ORDER BY f.bout_order DESC`
    )
    .all(eventId, eventId) as FightRow[];

  let aiCorrect = 0;
  let aiTotal = 0;
  const withValue = fights.map((f) => {
    if (f.winner_id !== null && f.ai_pick_id !== null) {
      aiTotal += 1;
      if (f.ai_pick_id === f.winner_id) aiCorrect += 1;
    }
    const {
      fighter_a_price_source,
      fighter_a_price_book,
      fighter_a_price_at,
      fighter_b_price_source,
      fighter_b_price_book,
      fighter_b_price_at,
      ...rest
    } = f;
    const qa = quoteOf(f.fighter_a_price, fighter_a_price_source, fighter_a_price_book, fighter_a_price_at);
    const qb = quoteOf(f.fighter_b_price, fighter_b_price_source, fighter_b_price_book, fighter_b_price_at);
    const a = sideValue(f.fighter_a_probability, qa, qb);
    const b = sideValue(f.fighter_b_probability, qb, qa);
    const note: VigNote | null = qa ? devigBlocker(qa, qb) : qb ? "ONE SIDE PRICED" : null;
    return {
      ...rest,
      fighter_a_fair: a.fair,
      fighter_b_fair: b.fair,
      fighter_a_edge: a.edge,
      fighter_b_edge: b.edge,
      fighter_a_ev: a.ev,
      fighter_b_ev: b.ev,
      market_devigged: qa || qb ? note === null : null,
      market_vig_note: note,
    };
  });

  return jsonOk({ event, fights: withValue, isPast: is_past === 1, aiCorrect, aiTotal });
}

export const GET = withErrorHandling("GET /api/events/[eventId]", getEvent);
