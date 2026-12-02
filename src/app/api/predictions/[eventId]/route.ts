import { getDb } from "@/lib/db";
import { idParam, jsonError, jsonOk, withErrorHandling } from "@/lib/api";
import { eventIsPastSql } from "@/lib/eventDates";

/**
 * GET /api/predictions/[eventId]
 *
 * Critic picks for one card: the event, its fights (with result columns,
 * null until decided), each critic's latest pick per fight and the sorted
 * list of critic names. `isPast` uses the shared cut-off in
 * src/lib/eventDates.ts (dated before yesterday; a TBA date is never past).
 */

interface EventMeta {
  id: number;
  name: string;
  date: string | null;
  venue: string | null;
  location: string | null;
  isPast: boolean;
}

async function getEventPredictions(
  _request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const id = idParam((await params).eventId, "event id");
  if (!id.ok) return id.response;
  const eventId = id.value;
  const db = getDb();

  const eventRow = db
    .prepare(
      `SELECT id, name, date, venue, location,
        ${eventIsPastSql("date")} AS is_past
       FROM events WHERE id = ?`
    )
    .get(eventId) as
    | { id: number; name: string; date: string | null; venue: string | null; location: string | null; is_past: number }
    | undefined;
  if (!eventRow) {
    return jsonError(404, "Event not found");
  }
  const { is_past, ...rest } = eventRow;
  const event: EventMeta = { ...rest, isPast: is_past === 1 };

  const fights = db
    .prepare(
      `SELECT f.id, fa.name as fighter_a_name, fb.name as fighter_b_name,
        f.fighter_a_id, f.fighter_b_id, f.bout_order,
        f.winner_id, f.result_method, f.result_round, f.result_time
       FROM fights f
       JOIN fighters fa ON f.fighter_a_id = fa.id
       JOIN fighters fb ON f.fighter_b_id = fb.id
       WHERE f.event_id = ?
       ORDER BY f.bout_order DESC`
    )
    .all(eventId);

  // One row per critic and fight: the latest, matching the leaderboard.
  const predictions = db
    .prepare(
      `SELECT p.* FROM predictions p
       JOIN fights f ON p.fight_id = f.id
       WHERE f.event_id = ? AND p.source_type = 'critic'
         AND p.id IN (SELECT MAX(p2.id) FROM predictions p2
                      JOIN fights f2 ON p2.fight_id = f2.id
                      WHERE f2.event_id = ? AND p2.source_type = 'critic'
                      GROUP BY p2.source_name, p2.fight_id)
       ORDER BY p.source_name`
    )
    .all(eventId, eventId);

  const critics = [...new Set((predictions as { source_name: string }[]).map((p) => p.source_name))].sort();

  return jsonOk({ event, fights, predictions, critics });
}

export const GET = withErrorHandling("GET /api/predictions/[eventId]", getEventPredictions);
