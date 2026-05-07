import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

interface FightResultRow {
  id: number;
  fighter_a_id: number;
  fighter_b_id: number;
  winner_id: number | null;
}

export async function GET() {
  const db = getDb();

  const rows = db
    .prepare(
      `SELECT f.id, f.fighter_a_id, f.fighter_b_id, f.winner_id
       FROM fights f
       JOIN events e ON f.event_id = e.id
       WHERE e.date >= date('now', '-7 day')`
    )
    .all() as FightResultRow[];

  const results = rows.map((r) => ({
    fightId: r.id,
    fighterAId: r.fighter_a_id,
    fighterBId: r.fighter_b_id,
    winnerId: r.winner_id,
    status: r.winner_id !== null ? "final" : "pending",
  }));

  return NextResponse.json(results);
}
