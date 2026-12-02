import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET() {
  const db = getDb();

  // One AI pick per decided fight: the AI row with the highest confidence,
  // ties broken by non-null reasoning, then latest created_at, then id.
  // (Filtering on confidence >= 0.5 double counted fights where both AI rows
  // were 0.5.)
  const results = db
    .prepare(
      `SELECT id, winner_id, picked_fighter_id
       FROM (
         SELECT f.id, f.winner_id, p.picked_fighter_id,
                ROW_NUMBER() OVER (
                  PARTITION BY p.fight_id
                  ORDER BY p.confidence DESC,
                           (p.reasoning IS NOT NULL) DESC,
                           p.created_at DESC,
                           p.id DESC
                ) AS rn
         FROM fights f
         JOIN predictions p ON p.fight_id = f.id
         WHERE f.winner_id IS NOT NULL
           AND p.source_type = 'ai'
       )
       WHERE rn = 1`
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
