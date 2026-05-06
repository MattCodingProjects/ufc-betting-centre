import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await params;
  const db = getDb();

  const event = db.prepare("SELECT * FROM events WHERE id = ?").get(eventId);
  if (!event) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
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

  return NextResponse.json({ event, fights });
}
