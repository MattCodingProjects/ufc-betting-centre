import { getDb } from "@/lib/db";
import { intParam, jsonOk, withErrorHandling } from "@/lib/api";
import { AI_PICK_CTE } from "@/lib/accuracy";
import { EVENT_IS_PAST } from "@/lib/eventDates";

/**
 * GET /api/events/archive?limit=20&offset=0
 *
 * Past events (dated before yesterday, see src/lib/eventDates.ts; TBA cards
 * without a date are never past), newest first, with fight and result counts, the main event
 * result and the AI pick tally per event (one AI pick per fight, see
 * src/lib/accuracy.ts).
 */

const ARCHIVE_DEFAULT_LIMIT = 20;
const ARCHIVE_MAX_LIMIT = 100;

interface ArchiveRow {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  fight_count: number;
  resolved_count: number;
  ai_correct: number;
  ai_total: number;
  main_fight_id: number | null;
  main_fighter_a_id: number | null;
  main_fighter_a_name: string | null;
  main_fighter_b_id: number | null;
  main_fighter_b_name: string | null;
  main_winner_id: number | null;
  main_winner_name: string | null;
  main_result_method: string | null;
  main_result_round: number | null;
  main_result_time: string | null;
}

export interface ArchiveMainEventResult {
  fight_id: number;
  fighter_a_id: number;
  fighter_b_id: number;
  winner_id: number | null;
  winner_name: string | null;
  method: string | null;
  round: number | null;
  time: string | null;
}

export interface ArchiveEvent {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  fight_count: number;
  resolved_count: number;
  ai_correct: number;
  ai_total: number;
  main_event: string | null;
  main_event_result: ArchiveMainEventResult | null;
}

export interface ArchiveResponse {
  events: ArchiveEvent[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

const PAST = EVENT_IS_PAST;

async function getArchive(request: Request) {
  const limit = intParam(request, "limit", {
    defaultValue: ARCHIVE_DEFAULT_LIMIT,
    min: 1,
    max: ARCHIVE_MAX_LIMIT,
  });
  if (!limit.ok) return limit.response;
  const offset = intParam(request, "offset", { defaultValue: 0, min: 0 });
  if (!offset.ok) return offset.response;

  const db = getDb();

  const { total } = db
    .prepare(`SELECT COUNT(*) AS total FROM events e WHERE ${PAST}`)
    .get() as { total: number };

  const rows = db
    .prepare(
      `WITH ${AI_PICK_CTE},
       page AS (
         SELECT e.id, e.name, e.date, e.venue, e.location,
           COUNT(f.id) AS fight_count,
           TOTAL(f.winner_id IS NOT NULL OR f.result_method IN ('Draw', 'No Contest')) AS resolved_count,
           TOTAL(f.winner_id IS NOT NULL AND ap.picked_fighter_id = f.winner_id) AS ai_correct,
           TOTAL(f.winner_id IS NOT NULL AND ap.picked_fighter_id IS NOT NULL) AS ai_total
         FROM events e
         LEFT JOIN fights f ON f.event_id = e.id
         LEFT JOIN ai_pick ap ON ap.fight_id = f.id
         WHERE ${PAST}
         GROUP BY e.id
         ORDER BY e.date DESC, e.id DESC
         LIMIT ? OFFSET ?
       ),
       main AS (
         SELECT f.id, f.event_id, f.fighter_a_id, f.fighter_b_id, f.winner_id,
           f.result_method, f.result_round, f.result_time,
           ROW_NUMBER() OVER (PARTITION BY f.event_id ORDER BY f.bout_order DESC, f.id ASC) AS rn
         FROM fights f
         WHERE f.event_id IN (SELECT id FROM page)
       )
       SELECT p.*,
         m.id AS main_fight_id,
         m.fighter_a_id AS main_fighter_a_id, fa.name AS main_fighter_a_name,
         m.fighter_b_id AS main_fighter_b_id, fb.name AS main_fighter_b_name,
         m.winner_id AS main_winner_id, fw.name AS main_winner_name,
         m.result_method AS main_result_method,
         m.result_round AS main_result_round,
         m.result_time AS main_result_time
       FROM page p
       LEFT JOIN main m ON m.event_id = p.id AND m.rn = 1
       LEFT JOIN fighters fa ON fa.id = m.fighter_a_id
       LEFT JOIN fighters fb ON fb.id = m.fighter_b_id
       LEFT JOIN fighters fw ON fw.id = m.winner_id
       ORDER BY p.date DESC, p.id DESC`
    )
    .all(limit.value, offset.value) as ArchiveRow[];

  const events: ArchiveEvent[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    date: r.date,
    venue: r.venue,
    location: r.location,
    fight_count: r.fight_count,
    resolved_count: r.resolved_count,
    ai_correct: r.ai_correct,
    ai_total: r.ai_total,
    main_event:
      r.main_fighter_a_name && r.main_fighter_b_name
        ? `${r.main_fighter_a_name} vs. ${r.main_fighter_b_name}`
        : null,
    main_event_result:
      r.main_fight_id !== null && r.main_fighter_a_id !== null && r.main_fighter_b_id !== null
        ? {
            fight_id: r.main_fight_id,
            fighter_a_id: r.main_fighter_a_id,
            fighter_b_id: r.main_fighter_b_id,
            winner_id: r.main_winner_id,
            winner_name: r.main_winner_name,
            method: r.main_result_method,
            round: r.main_result_round,
            time: r.main_result_time,
          }
        : null,
  }));

  const body: ArchiveResponse = {
    events,
    total,
    limit: limit.value,
    offset: offset.value,
    hasMore: offset.value + events.length < total,
  };
  return jsonOk(body);
}

export const GET = withErrorHandling("GET /api/events/archive", getArchive);
