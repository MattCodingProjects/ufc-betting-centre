import { getDb } from "@/lib/db";
import { idParam, jsonError, jsonOk } from "@/lib/api";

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

  const fights = db
    .prepare(
      `SELECT f.*,
        fa.name as fighter_a_name, fa.record_wins as fighter_a_wins,
        fa.record_losses as fighter_a_losses, fa.record_draws as fighter_a_draws,
        fa.photo_url as fighter_a_photo,
        fb.name as fighter_b_name, fb.record_wins as fighter_b_wins,
        fb.record_losses as fighter_b_losses, fb.record_draws as fighter_b_draws,
        fb.photo_url as fighter_b_photo,
        (SELECT confidence FROM predictions WHERE fight_id = f.id AND source_type = 'ai' AND picked_fighter_id = f.fighter_a_id LIMIT 1) as fighter_a_probability,
        (SELECT confidence FROM predictions WHERE fight_id = f.id AND source_type = 'ai' AND picked_fighter_id = f.fighter_b_id LIMIT 1) as fighter_b_probability
       FROM fights f
       JOIN fighters fa ON f.fighter_a_id = fa.id
       JOIN fighters fb ON f.fighter_b_id = fb.id
       WHERE f.event_id = ?
       ORDER BY f.bout_order DESC`
    )
    .all(eventId);

  return jsonOk({ event, fights });
}
