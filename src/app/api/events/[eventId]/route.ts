import { getDb } from "@/lib/db";
import { idParam, jsonError, jsonOk } from "@/lib/api";
import { AI_PICK_CTE } from "@/lib/accuracy";
import { eventIsPastSql } from "@/lib/eventDates";

interface FightResultRow {
  winner_id: number | null;
  ai_pick_id: number | null;
}

/**
 * GET /api/events/[eventId]: the event, its fights (main event first) and a
 * results summary. Each fight carries the result columns (winner_id,
 * result_method, result_round, result_time, result_detail) and ai_pick_id,
 * the fighter the AI picked (one AI pick per fight, see src/lib/accuracy.ts).
 * `isPast` uses the same cutoff as /api/events and /api/events/archive;
 * aiCorrect / aiTotal count decided fights that have an AI pick.
 */
export async function GET(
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
      `WITH ${AI_PICK_CTE}
       SELECT f.*,
        fa.name as fighter_a_name, fa.record_wins as fighter_a_wins,
        fa.record_losses as fighter_a_losses, fa.record_draws as fighter_a_draws,
        fa.photo_url as fighter_a_photo,
        fb.name as fighter_b_name, fb.record_wins as fighter_b_wins,
        fb.record_losses as fighter_b_losses, fb.record_draws as fighter_b_draws,
        fb.photo_url as fighter_b_photo,
        (SELECT confidence FROM predictions WHERE fight_id = f.id AND source_type = 'ai' AND picked_fighter_id = f.fighter_a_id LIMIT 1) as fighter_a_probability,
        (SELECT confidence FROM predictions WHERE fight_id = f.id AND source_type = 'ai' AND picked_fighter_id = f.fighter_b_id LIMIT 1) as fighter_b_probability,
        ap.picked_fighter_id as ai_pick_id
       FROM fights f
       JOIN fighters fa ON f.fighter_a_id = fa.id
       JOIN fighters fb ON f.fighter_b_id = fb.id
       LEFT JOIN ai_pick ap ON ap.fight_id = f.id
       WHERE f.event_id = ?
       ORDER BY f.bout_order DESC`
    )
    .all(eventId) as FightResultRow[];

  let aiCorrect = 0;
  let aiTotal = 0;
  for (const f of fights) {
    if (f.winner_id === null || f.ai_pick_id === null) continue;
    aiTotal += 1;
    if (f.ai_pick_id === f.winner_id) aiCorrect += 1;
  }

  return jsonOk({ event, fights, isPast: is_past === 1, aiCorrect, aiTotal });
}
