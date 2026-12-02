import { idParam, jsonError, jsonOk } from "@/lib/api";
import { getDb } from "@/lib/db";

type BoutResult = "W" | "L" | "PENDING";

interface BoutRow {
  fight_id: number;
  event_id: number;
  event_name: string;
  date: string;
  weight_class: string | null;
  winner_id: number | null;
  opponent_id: number;
  opponent_name: string;
  ai_pick_id: number | null;
}

interface Bout extends BoutRow {
  result: BoutResult;
}

interface Streak {
  type: "W" | "L";
  count: number;
}

/** Local calendar date `days` days from now as "YYYY-MM-DD". */
function localDateOffset(days: number): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/**
 * Streak over decided bouts, most recent first. Bouts without a recorded
 * winner (not yet entered, draw or no contest) are skipped.
 */
function computeStreak(history: Bout[]): Streak | null {
  let streak: Streak | null = null;
  for (const bout of history) {
    if (bout.result === "PENDING") continue;
    if (!streak) {
      streak = { type: bout.result, count: 1 };
    } else if (bout.result === streak.type) {
      streak.count += 1;
    } else {
      break;
    }
  }
  return streak;
}

const BOUTS_SQL = `
  SELECT f.id AS fight_id, f.event_id, e.name AS event_name, e.date, f.weight_class, f.winner_id,
    CASE WHEN f.fighter_a_id = :id THEN f.fighter_b_id ELSE f.fighter_a_id END AS opponent_id,
    CASE WHEN f.fighter_a_id = :id THEN fb.name ELSE fa.name END AS opponent_name,
    (SELECT p.picked_fighter_id FROM predictions p WHERE p.fight_id = f.id AND p.source_type = 'ai'
      ORDER BY p.confidence DESC, p.id DESC LIMIT 1) AS ai_pick_id
  FROM fights f JOIN events e ON e.id = f.event_id
  JOIN fighters fa ON fa.id = f.fighter_a_id JOIN fighters fb ON fb.id = f.fighter_b_id
  WHERE :id IN (f.fighter_a_id, f.fighter_b_id)
  ORDER BY e.date DESC, f.bout_order DESC
`;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ fighterId: string }> }
) {
  const { fighterId } = await params;
  const checked = idParam(fighterId, "fighterId");
  if (!checked.ok) return checked.response;
  const id = checked.value;

  const db = getDb();

  const fighter = db.prepare("SELECT * FROM fighters WHERE id = ?").get(id);
  if (!fighter) {
    return jsonError(404, "Fighter not found");
  }

  const rows = db.prepare(BOUTS_SQL).all({ id }) as BoutRow[];

  // A bout counts as upcoming from the day before its date onward (time zone
  // slack for cards that run past midnight) until a winner is recorded.
  const cutoff = localDateOffset(-1);
  const upcoming: Bout[] = [];
  const history: Bout[] = [];
  for (const row of rows) {
    if (row.winner_id === null && row.date >= cutoff) {
      upcoming.push({ ...row, result: "PENDING" });
    } else {
      const result: BoutResult =
        row.winner_id === null ? "PENDING" : row.winner_id === id ? "W" : "L";
      history.push({ ...row, result });
    }
  }
  // Soonest bout first.
  upcoming.reverse();

  return jsonOk({ fighter, upcoming, history, streak: computeStreak(history) });
}
