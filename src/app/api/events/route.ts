import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET() {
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
         LIMIT 1) as main_event
       FROM events e
       WHERE e.date >= date('now', '-1 day')
       ORDER BY e.date ASC`
    )
    .all();

  return NextResponse.json(events);
}
