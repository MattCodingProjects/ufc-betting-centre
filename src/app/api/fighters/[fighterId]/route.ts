import { idParam, jsonError, jsonOk } from "@/lib/api";
import { getDb } from "@/lib/db";
import { EVENT_IS_CURRENT } from "@/lib/eventDates";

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
      ORDER BY p.confidence DESC, p.id DESC LIMIT 1) AS ai_pick_id,
    ${EVENT_IS_CURRENT} AS is_current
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

  const rows = db.prepare(BOUTS_SQL).all({ id }) as (BoutRow & { is_current: number })[];

  // A bout is upcoming until a winner is recorded while its event is current
  // (the shared UTC cut-off in src/lib/eventDates.ts, which keeps the day
  // after the card and TBA dates current, the same as the events routes).
  const upcoming: Bout[] = [];
  const history: Bout[] = [];
  for (const { is_current, ...row } of rows) {
    if (row.winner_id === null && is_current === 1) {
      upcoming.push({ ...row, result: "PENDING" });
    } else {
      const result: BoutResult =
        row.winner_id === null ? "PENDING" : row.winner_id === id ? "W" : "L";
      history.push({ ...row, result });
    }
  }
  // Soonest bout first; TBA cards (no date) after every dated bout.
  upcoming.reverse();
  upcoming.sort((a, b) => Number(a.date === "") - Number(b.date === ""));

  return jsonOk({ fighter, upcoming, history, streak: computeStreak(history) });
}
