import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET() {
  const db = getDb();

  // Get all fights that have both a winner AND an AI prediction
  const results = db
    .prepare(
      `SELECT f.id, f.winner_id, p.picked_fighter_id
       FROM fights f
       JOIN predictions p ON p.fight_id = f.id
       WHERE f.winner_id IS NOT NULL
         AND p.source_type = 'ai'
         AND p.confidence >= 0.5`
    )
    .all() as { id: number; winner_id: number; picked_fighter_id: number }[];

  if (results.length === 0) {
    return NextResponse.json({
      accuracy: null,
      correct: 0,
      total: 0,
      message: "No completed events with predictions yet",
    });
  }

  const correct = results.filter(
    (r) => r.winner_id === r.picked_fighter_id
  ).length;
  const total = results.length;
  const accuracy = Math.round((correct / total) * 100);

  return NextResponse.json({ accuracy, correct, total });
}
