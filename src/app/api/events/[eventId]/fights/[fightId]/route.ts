import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ eventId: string; fightId: string }> }
) {
  const { fightId } = await params;
  const db = getDb();

  const fight = db
    .prepare("SELECT * FROM fights WHERE id = ?")
    .get(fightId);

  if (!fight) {
    return NextResponse.json({ error: "Fight not found" }, { status: 404 });
  }

  const fightData = fight as { fighter_a_id: number; fighter_b_id: number };
  const fighterA = db.prepare("SELECT * FROM fighters WHERE id = ?").get(fightData.fighter_a_id);
  const fighterB = db.prepare("SELECT * FROM fighters WHERE id = ?").get(fightData.fighter_b_id);

  const predictions = db
    .prepare("SELECT * FROM predictions WHERE fight_id = ? ORDER BY source_type ASC, created_at DESC")
    .all(fightId);

  const recommendedBets = db
    .prepare("SELECT * FROM recommended_bets WHERE fight_id = ? ORDER BY confidence DESC")
    .all(fightId);

  const socialPosts = db
    .prepare("SELECT * FROM social_posts WHERE fight_id = ? ORDER BY posted_at DESC LIMIT 20")
    .all(fightId);

  return NextResponse.json({
    fight: fightData,
    fighterA,
    fighterB,
    predictions,
    recommendedBets,
    socialPosts,
  });
}
