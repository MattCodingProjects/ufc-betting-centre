import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";

interface FightResultRow {
  id: number;
  fighter_a_id: number;
  fighter_b_id: number;
  winner_id: number | null;
}

// Upper bound on fight ids per request; keeps the IN (...) list small.
const MAX_IDS = 100;

// Parses `?ids=1,2,3`. Returns null when the param is absent, an error string
// when it is malformed, or the de-duplicated list of positive integer ids.
function parseIds(raw: string | null): number[] | string | null {
  if (raw === null) return null;
  const parts = raw.split(",").map((s) => s.trim()).filter((s) => s !== "");
  const ids = new Set<number>();
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return `Invalid fight id: ${part}`;
    const n = Number(part);
    if (!Number.isSafeInteger(n) || n <= 0) return `Invalid fight id: ${part}`;
    ids.add(n);
  }
  if (ids.size > MAX_IDS) return `Too many fight ids (max ${MAX_IDS})`;
  return [...ids];
}

export async function GET(request: NextRequest) {
  const parsed = parseIds(request.nextUrl.searchParams.get("ids"));
  if (typeof parsed === "string") {
    return NextResponse.json({ error: parsed }, { status: 400 });
  }

  const db = getDb();
  let rows: FightResultRow[];

  if (parsed === null) {
    // Fallback when no ids are given: fights from the last week.
    rows = db
      .prepare(
        `SELECT f.id, f.fighter_a_id, f.fighter_b_id, f.winner_id
         FROM fights f
         JOIN events e ON f.event_id = e.id
         WHERE e.date >= date('now', '-7 day')`
      )
      .all() as FightResultRow[];
  } else if (parsed.length === 0) {
    rows = [];
  } else {
    // Explicit ids: no date window, so legs graded long ago stay graded.
    const placeholders = parsed.map(() => "?").join(",");
    rows = db
      .prepare(
        `SELECT id, fighter_a_id, fighter_b_id, winner_id
         FROM fights
         WHERE id IN (${placeholders})`
      )
      .all(...parsed) as FightResultRow[];
  }

  const results = rows.map((r) => ({
    fightId: r.id,
    fighterAId: r.fighter_a_id,
    fighterBId: r.fighter_b_id,
    winnerId: r.winner_id,
    status: r.winner_id !== null ? "final" : "pending",
  }));

  return NextResponse.json(results);
}
