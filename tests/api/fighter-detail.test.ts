import Database from "better-sqlite3";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";

/**
 * GET /api/fighters/[fighterId] splits bouts into upcoming and history with
 * the shared UTC cut-off from src/lib/eventDates.ts, whatever the server's
 * local time zone, and keeps TBA cards (date '') upcoming.
 */

const dbFile = setupSeededDb();

interface BoutJson {
  fight_id: number;
  date: string;
  result: string;
  is_current?: unknown;
}
interface FighterJson {
  upcoming: BoutJson[];
  history: BoutJson[];
}

let fighterId = 0;
const fights: Record<"yesterday" | "older" | "tba", number> = { yesterday: 0, older: 0, tba: 0 };

beforeAll(() => {
  const db = new Database(dbFile());
  try {
    const [a, b] = db.prepare("SELECT id FROM fighters ORDER BY id LIMIT 2").all() as { id: number }[];
    fighterId = a.id;
    const addCard = (key: keyof typeof fights, dateSql: string) => {
      const eventId = db
        .prepare(`INSERT INTO events (name, date) VALUES (?, ${dateSql})`)
        .run(`Cut-off test ${key}`).lastInsertRowid;
      fights[key] = Number(
        db
          .prepare("INSERT INTO fights (event_id, fighter_a_id, fighter_b_id, bout_order) VALUES (?, ?, ?, 1)")
          .run(eventId, a.id, b.id).lastInsertRowid
      );
    };
    // No winner recorded for any of them.
    addCard("yesterday", "date('now', '-1 day')");
    addCard("older", "date('now', '-2 day')");
    addCard("tba", "''");
  } finally {
    db.close();
  }
});

const ORIGINAL_TZ = process.env.TZ;
afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

async function getFighter(): Promise<FighterJson> {
  const { GET } = await import("@/app/api/fighters/[fighterId]/route");
  const res = await callRoute<FighterJson>(GET, `/api/fighters/${fighterId}`, {
    fighterId: String(fighterId),
  });
  expect(res.status).toBe(200);
  return res.body;
}

describe("GET /api/fighters/[fighterId] upcoming cut-off", () => {
  // UTC-12 and UTC+14 differ from UTC by a calendar day for part of every
  // UTC day, so a local-time cut-off misclassifies one of these cards in at
  // least one of the zones at any hour.
  it.each(["UTC", "Etc/GMT+12", "Etc/GMT-14"])("uses the SQLite UTC cut-off with TZ=%s", async (tz) => {
    process.env.TZ = tz;
    const body = await getFighter();
    const upcoming = body.upcoming.map((b) => b.fight_id);
    const history = body.history.map((b) => b.fight_id);
    expect(upcoming).toContain(fights.yesterday);
    expect(upcoming).toContain(fights.tba);
    expect(history).toContain(fights.older);
    expect(history).not.toContain(fights.yesterday);
    expect(history).not.toContain(fights.tba);
    expect(upcoming).not.toContain(fights.older);
  });

  it("lists TBA bouts after dated ones and does not leak the helper column", async () => {
    const body = await getFighter();
    expect(body.upcoming.at(-1)?.fight_id).toBe(fights.tba);
    expect(body.upcoming[0].date).not.toBe("");
    for (const bout of [...body.upcoming, ...body.history]) expect(bout).not.toHaveProperty("is_current");
  });
});
