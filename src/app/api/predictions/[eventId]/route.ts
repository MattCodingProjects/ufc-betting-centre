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

  if (!db.prepare("SELECT 1 FROM events WHERE id = ?").get(eventId)) {
    return jsonError(404, "Event not found");
  }

  const fights = db
    .prepare(
      `SELECT f.id, fa.name as fighter_a_name, fb.name as fighter_b_name,
        f.fighter_a_id, f.fighter_b_id, f.bout_order
       FROM fights f
       JOIN fighters fa ON f.fighter_a_id = fa.id
       JOIN fighters fb ON f.fighter_b_id = fb.id
       WHERE f.event_id = ?
       ORDER BY f.bout_order DESC`
    )
    .all(eventId);

  const predictions = db
    .prepare(
      `SELECT p.* FROM predictions p
       JOIN fights f ON p.fight_id = f.id
       WHERE f.event_id = ? AND p.source_type = 'critic'
       ORDER BY p.source_name`
    )
    .all(eventId);

  const critics = [...new Set((predictions as { source_name: string }[]).map((p) => p.source_name))].sort();

  return jsonOk({ fights, predictions, critics });
}
