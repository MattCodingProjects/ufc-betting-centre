import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ fighterId: string }> }
) {
  const { fighterId } = await params;
  const db = getDb();

  const fighter = db.prepare("SELECT * FROM fighters WHERE id = ?").get(fighterId);
  if (!fighter) {
    return NextResponse.json({ error: "Fighter not found" }, { status: 404 });
  }

  const recentFights = db
    .prepare(
      `SELECT f.id, e.name as event_name, e.date,
        CASE
          WHEN f.fighter_a_id = ? THEN fb.name
          ELSE fa.name
        END as opponent_name,
        f.weight_class
       FROM fights f
       JOIN events e ON f.event_id = e.id
       JOIN fighters fa ON f.fighter_a_id = fa.id
       JOIN fighters fb ON f.fighter_b_id = fb.id
       WHERE f.fighter_a_id = ? OR f.fighter_b_id = ?
       ORDER BY e.date DESC
       LIMIT 10`
    )
    .all(fighterId, fighterId, fighterId);

  return NextResponse.json({ fighter, recentFights });
}
