import { jsonOk, withErrorHandling } from "@/lib/api";
import { getDb } from "@/lib/db";
import { EVENT_IS_CURRENT, currentEventsOrderSql } from "@/lib/eventDates";

async function getEvents() {
  const db = getDb();

  const events = db
    .prepare(
      `SELECT e.*,
        (SELECT COUNT(*) FROM fights WHERE event_id = e.id) as fight_count,
        (SELECT fa.name || ' vs. ' || fb.name
         FROM fights f
         JOIN fighters fa ON f.fighter_a_id = fa.id
         JOIN fighters fb ON f.fighter_b_id = fb.id
         WHERE f.event_id = e.id
         ORDER BY f.bout_order DESC
         LIMIT 1) as main_event,
        (SELECT fa.name FROM fights f
         JOIN fighters fa ON f.fighter_a_id = fa.id
         WHERE f.event_id = e.id ORDER BY f.bout_order DESC LIMIT 1) as fighter_a_name,
        (SELECT fb.name FROM fights f
         JOIN fighters fb ON f.fighter_b_id = fb.id
         WHERE f.event_id = e.id ORDER BY f.bout_order DESC LIMIT 1) as fighter_b_name,
        (SELECT fa.photo_url FROM fights f
         JOIN fighters fa ON f.fighter_a_id = fa.id
         WHERE f.event_id = e.id ORDER BY f.bout_order DESC LIMIT 1) as fighter_a_photo,
        (SELECT fb.photo_url FROM fights f
         JOIN fighters fb ON f.fighter_b_id = fb.id
         WHERE f.event_id = e.id ORDER BY f.bout_order DESC LIMIT 1) as fighter_b_photo,
        (SELECT COUNT(*) FROM predictions p
         JOIN fights f ON p.fight_id = f.id
         WHERE f.event_id = e.id AND p.source_type = 'ai') as ai_pick_count,
        (SELECT COUNT(*) FROM recommended_bets rb
         JOIN fights f ON rb.fight_id = f.id
         WHERE f.event_id = e.id) as recommended_bet_count
       FROM events e
       WHERE ${EVENT_IS_CURRENT}
       ORDER BY ${currentEventsOrderSql()}`
    )
    .all();

  return jsonOk(events);
}

export const GET = withErrorHandling("GET /api/events", getEvents);
