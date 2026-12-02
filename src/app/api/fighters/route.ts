import { jsonOk, withErrorHandling } from "@/lib/api";
import { getDb } from "@/lib/db";
import { EVENT_IS_CURRENT, currentEventsOrderSql, eventIsCurrentSql } from "@/lib/eventDates";

async function getFighters() {
  const db = getDb();

  const events = db
    .prepare(
      `SELECT id, name, date, venue, location
       FROM events
       WHERE ${eventIsCurrentSql("date")}
       ORDER BY ${currentEventsOrderSql("date", "id")}`
    )
    .all() as Array<{
      id: number;
      name: string;
      date: string;
      venue: string | null;
      location: string | null;
    }>;

  const rows = db
    .prepare(
      `SELECT f.event_id, f.bout_order, f.weight_class,
        fa.id as a_id, fa.name as a_name, fa.photo_url as a_photo,
        fa.record_wins as a_w, fa.record_losses as a_l, fa.record_draws as a_d,
        fb.id as b_id, fb.name as b_name, fb.photo_url as b_photo,
        fb.record_wins as b_w, fb.record_losses as b_l, fb.record_draws as b_d
       FROM fights f
       JOIN fighters fa ON f.fighter_a_id = fa.id
       JOIN fighters fb ON f.fighter_b_id = fb.id
       JOIN events e ON f.event_id = e.id
       WHERE ${EVENT_IS_CURRENT}
       ORDER BY f.event_id, f.bout_order DESC`
    )
    .all() as Array<{
      event_id: number;
      bout_order: number;
      weight_class: string | null;
      a_id: number; a_name: string; a_photo: string | null;
      a_w: number; a_l: number; a_d: number;
      b_id: number; b_name: string; b_photo: string | null;
      b_w: number; b_l: number; b_d: number;
    }>;

  const result = events.map((ev) => {
    const fights = rows
      .filter((r) => r.event_id === ev.id)
      .map((r) => ({
        bout_order: r.bout_order,
        weight_class: r.weight_class,
        fighter_a: {
          id: r.a_id,
          name: r.a_name,
          photo_url: r.a_photo,
          record: `${r.a_w}-${r.a_l}-${r.a_d}`,
        },
        fighter_b: {
          id: r.b_id,
          name: r.b_name,
          photo_url: r.b_photo,
          record: `${r.b_w}-${r.b_l}-${r.b_d}`,
        },
      }));
    return { ...ev, fights };
  });

  return jsonOk(result);
}

export const GET = withErrorHandling("GET /api/fighters", getFighters);
