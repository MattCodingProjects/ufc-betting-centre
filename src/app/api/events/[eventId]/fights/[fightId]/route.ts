import { getDb } from "@/lib/db";
import { idParam, jsonError, jsonOk, withErrorHandling } from "@/lib/api";

interface FightRow {
  id: number;
  event_id: number;
  fighter_a_id: number;
  fighter_b_id: number;
  bout_order: number;
  card_position: string;
  [key: string]: unknown;
}

interface EventSummary {
  id: number;
  name: string;
  date: string;
  venue: string;
}

type BoutLabel = "MAIN EVENT" | "CO-MAIN" | "MAIN CARD" | "PRELIM";

function computeBoutLabel(fight: FightRow, orders: number[]): BoutLabel {
  // orders is sorted descending: the highest bout_order is the main event,
  // the next one is the co-main.
  if (orders.length > 0 && fight.bout_order === orders[0]) return "MAIN EVENT";
  if (orders.length > 1 && fight.bout_order === orders[1]) return "CO-MAIN";
  return fight.card_position === "main" ? "MAIN CARD" : "PRELIM";
}

async function getFight(
  _request: Request,
  { params }: { params: Promise<{ eventId: string; fightId: string }> }
) {
  const { eventId: rawEventId, fightId: rawFightId } = await params;
  const eventIdParam = idParam(rawEventId, "eventId");
  if (!eventIdParam.ok) return eventIdParam.response;
  const fightIdParam = idParam(rawFightId, "fightId");
  if (!fightIdParam.ok) return fightIdParam.response;
  const eventId = eventIdParam.value;
  const fightId = fightIdParam.value;

  const db = getDb();

  const fight = db
    .prepare("SELECT * FROM fights WHERE id = ?")
    .get(fightId) as FightRow | undefined;

  if (!fight || fight.event_id !== eventId) {
    return jsonError(404, "Fight not found");
  }

  const event = db
    .prepare("SELECT id, name, date, venue FROM events WHERE id = ?")
    .get(eventId) as EventSummary | undefined;

  if (!event) {
    return jsonError(404, "Event not found");
  }

  const orders = (
    db
      .prepare(
        "SELECT DISTINCT bout_order FROM fights WHERE event_id = ? ORDER BY bout_order DESC LIMIT 2"
      )
      .all(eventId) as { bout_order: number }[]
  ).map((r) => r.bout_order);
  const boutLabel = computeBoutLabel(fight, orders);

  const fighterA = db.prepare("SELECT * FROM fighters WHERE id = ?").get(fight.fighter_a_id);
  const fighterB = db.prepare("SELECT * FROM fighters WHERE id = ?").get(fight.fighter_b_id);

  const predictions = db
    .prepare(
      `SELECT * FROM predictions WHERE fight_id = ?
       ORDER BY source_type ASC, (reasoning IS NULL) ASC, confidence DESC, created_at DESC, id DESC`
    )
    .all(fightId);

  const recommendedBets = db
    .prepare("SELECT * FROM recommended_bets WHERE fight_id = ? ORDER BY confidence DESC")
    .all(fightId);

  const socialPosts = db
    .prepare("SELECT * FROM social_posts WHERE fight_id = ? ORDER BY posted_at DESC LIMIT 20")
    .all(fightId);

  return jsonOk({
    fight,
    event,
    boutLabel,
    fighterA,
    fighterB,
    predictions,
    recommendedBets,
    socialPosts,
  });
}

export const GET = withErrorHandling("GET /api/events/[eventId]/fights/[fightId]", getFight);
