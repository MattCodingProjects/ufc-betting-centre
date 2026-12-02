import Database from "better-sqlite3";
import { beforeAll, describe, expect, it } from "vitest";
import { setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";

/**
 * GET /api/fighters/[fighterId] returns how each past bout ended, classes a
 * recorded draw or no contest as history (not upcoming) and derives a
 * missing division from the latest bout label.
 */

const dbFile = setupSeededDb();

interface BoutJson {
  fight_id: number;
  result: string;
  result_method: string | null;
  result_round: number | null;
  result_time: string | null;
}
interface FighterJson {
  fighter: { id: number; weight_class: string | null };
  upcoming: BoutJson[];
  history: BoutJson[];
  streak: { type: string; count: number } | null;
}

const fights = { draw: 0, nc: 0 };

beforeAll(() => {
  const db = new Database(dbFile());
  try {
    db.prepare("UPDATE fighters SET weight_class = NULL WHERE id = 17").run();
    // Yesterday's card is still current; a recorded result moves it to history.
    const eventId = db
      .prepare("INSERT INTO events (name, date) VALUES ('Results test', date('now', '-1 day'))")
      .run().lastInsertRowid;
    const add = (method: string) =>
      Number(
        db
          .prepare(
            `INSERT INTO fights (event_id, fighter_a_id, fighter_b_id, bout_order, weight_class, result_method, result_round, result_time)
             VALUES (?, 17, 18, 1, 'Featherweight Bout', ?, 3, '5:00')`
          )
          .run(eventId, method).lastInsertRowid
      );
    fights.draw = add("Draw");
    fights.nc = add("No Contest");
  } finally {
    db.close();
  }
});

async function getFighter(id: number) {
  const { GET } = await import("@/app/api/fighters/[fighterId]/route");
  const res = await callRoute<FighterJson>(GET, `/api/fighters/${id}`, { fighterId: String(id) });
  expect(res.status).toBe(200);
  return res.body;
}

describe("GET /api/fighters/[fighterId] results", () => {
  it("includes method, round and time on history bouts", async () => {
    const body = await getFighter(17);
    const sub = body.history.find((b) => b.fight_id === 31);
    expect(sub).toMatchObject({ result: "W", result_method: "Submission", result_round: 3, result_time: "4:25" });
    const ko = body.history.find((b) => b.fight_id === 47);
    expect(ko).toMatchObject({ result: "L", result_method: "KO/TKO", result_round: 2 });
  });

  it("files a recorded draw or no contest under history as D / NC", async () => {
    const body = await getFighter(17);
    const upcomingIds = body.upcoming.map((b) => b.fight_id);
    expect(upcomingIds).not.toContain(fights.draw);
    expect(upcomingIds).not.toContain(fights.nc);
    expect(body.history.find((b) => b.fight_id === fights.draw)?.result).toBe("D");
    expect(body.history.find((b) => b.fight_id === fights.nc)?.result).toBe("NC");
    // Draws and no contests do not break or start a streak.
    expect(body.streak).toEqual({ type: "W", count: 1 });
  });

  it("derives a missing division from the latest bout label", async () => {
    const body = await getFighter(17);
    expect(body.fighter.weight_class).toBe("Featherweight");
  });
});
