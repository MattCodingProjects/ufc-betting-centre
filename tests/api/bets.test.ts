import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { openRawDb, setupSeededDb } from "../helpers/db";
import { callRoute } from "../helpers/route";
import type { BetView, BetsResponse } from "@/lib/bets";

const dbFile = setupSeededDb();

// Demo fight 1 is the upcoming main event of event 1 (no result).
const UPCOMING = 1;

async function listRoute() {
  return import("@/app/api/bets/route");
}
async function itemRoute() {
  return import("@/app/api/bets/[id]/route");
}

function json(method: string, body: unknown, headers: Record<string, string> = {}) {
  return {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

interface FightRow {
  id: number;
  fighter_a_id: number;
  fighter_b_id: number;
  winner_id: number | null;
  result_method: string | null;
  event_date: string;
}

function query<T>(sql: string, ...args: unknown[]): T[] {
  const raw = openRawDb(dbFile());
  try {
    return raw.prepare(sql).all(...args) as T[];
  } finally {
    raw.close();
  }
}

function exec(sql: string, ...args: unknown[]) {
  const db = new Database(dbFile());
  try {
    db.prepare(sql).run(...args);
  } finally {
    db.close();
  }
}

function fight(id: number): FightRow {
  return query<FightRow>(
    `SELECT f.id, f.fighter_a_id, f.fighter_b_id, f.winner_id, f.result_method, e.date AS event_date
     FROM fights f JOIN events e ON e.id = f.event_id WHERE f.id = ?`,
    id
  )[0];
}

/** Past demo fights with a winner, in id order. */
function decidedFights(): FightRow[] {
  return query<FightRow>(
    `SELECT f.id, f.fighter_a_id, f.fighter_b_id, f.winner_id, f.result_method, e.date AS event_date
     FROM fights f JOIN events e ON e.id = f.event_id
     WHERE f.winner_id IS NOT NULL ORDER BY f.id`
  );
}

const loser = (f: FightRow) => (f.winner_id === f.fighter_a_id ? f.fighter_b_id : f.fighter_a_id);

async function create(body: unknown) {
  const { POST } = await listRoute();
  return callRoute<BetView & { error?: string }>(POST, "/api/bets", {}, json("POST", body));
}

async function list(query = "") {
  const { GET } = await listRoute();
  return callRoute<BetsResponse>(GET, `/api/bets${query}`);
}

async function patch(id: number | string, body: unknown, headers: Record<string, string> = {}) {
  const { PATCH } = await itemRoute();
  return callRoute<BetView & { error?: string }>(PATCH, `/api/bets/${id}`, { id: String(id) }, json("PATCH", body, headers));
}

async function remove(id: number | string, headers: Record<string, string> = {}) {
  const { DELETE } = await itemRoute();
  return callRoute<{ deleted?: number; error?: string }>(DELETE, `/api/bets/${id}`, { id: String(id) }, {
    method: "DELETE",
    headers,
  });
}

describe("POST /api/bets", () => {
  it("logs a single moneyline bet with the fighter's name as label", async () => {
    const f = fight(UPCOMING);
    const res = await create({ stake: 25, legs: [{ fightId: f.id, fighterId: f.fighter_a_id, odds: 1.8 }] });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.body).toMatchObject({ kind: "single", stake: 25, odds: 1.8, status: "open", payout: null });
    expect(res.body.legs).toHaveLength(1);
    expect(res.body.legs[0]).toMatchObject({
      fightId: f.id,
      market: "moneyline",
      selection: `ml:${f.fighter_a_id}`,
      odds: 1.8,
      status: "open",
    });
    expect(res.body.legs[0].label.length).toBeGreaterThan(0);
    expect(res.body.placedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });

  it("accepts American odds text and a free-text pick", async () => {
    const res = await create({
      stake: "10",
      legs: [{ fightId: UPCOMING, selection: "Over 1.5 rounds", market: "rounds", odds: "+150" }],
      note: "  test  note ",
      book: "MyBook",
      modelProbability: 0.55,
    });
    expect(res.status).toBe(201);
    expect(res.body.odds).toBe(2.5);
    expect(res.body.note).toBe("test note");
    expect(res.body.book).toBe("MyBook");
    expect(res.body.modelProbability).toBe(0.55);
    expect(res.body.legs[0]).toMatchObject({ selection: "bet:over 1.5 rounds", label: "Over 1.5 rounds", market: "rounds" });
  });

  it("logs a parlay with the product of the leg prices", async () => {
    const res = await create({
      stake: 10,
      kind: "parlay",
      legs: [
        { fightId: UPCOMING, selection: `ml:${fight(UPCOMING).fighter_b_id}`, odds: 2 },
        { fightId: 13, selection: `ml:${fight(13).fighter_a_id}`, odds: 1.5 },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.kind).toBe("parlay");
    expect(res.body.odds).toBe(3);
    expect(res.body.legs.map((l) => l.odds)).toEqual([2, 1.5]);
  });

  it("refuses cross-origin requests (403)", async () => {
    const { POST } = await listRoute();
    const res = await callRoute(
      POST,
      "/api/bets",
      {},
      json("POST", { stake: 1, legs: [{ fightId: 1, fighterId: fight(1).fighter_a_id, odds: 2 }] }, {
        origin: "https://evil.example",
      })
    );
    expect(res.status).toBe(403);
  });

  it("refuses a non-JSON content type (415)", async () => {
    const { POST } = await listRoute();
    const res = await callRoute(POST, "/api/bets", {}, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
    expect(res.status).toBe(415);
  });

  it("refuses an oversized body (413)", async () => {
    const res = await create({ stake: 1, legs: [], note: "x".repeat(9000) });
    expect(res.status).toBe(413);
  });

  it("refuses malformed JSON (400)", async () => {
    const res = await create("{not json");
    expect(res.status).toBe(400);
  });

  const leg = () => ({ fightId: UPCOMING, fighterId: fight(UPCOMING).fighter_a_id, odds: 2 });

  it.each([
    ["a stake of zero", () => ({ stake: 0, legs: [leg()] }), /stake/],
    ["a negative stake", () => ({ stake: -5, legs: [leg()] }), /stake/],
    ["a stake as words", () => ({ stake: "ten", legs: [leg()] }), /stake/],
    ["no legs", () => ({ stake: 5, legs: [] }), /legs/],
    ["odds below 1.01", () => ({ stake: 5, legs: [{ ...leg(), odds: 1.001 }] }), /odds/],
    ["odds above 1001", () => ({ stake: 5, legs: [{ ...leg(), odds: 1500 }] }), /odds/],
    ["single with two legs", () => ({ stake: 5, kind: "single", legs: [leg(), { ...leg(), fightId: 13, fighterId: fight(13).fighter_a_id }] }), /single/i],
    ["parlay with one leg", () => ({ stake: 5, kind: "parlay", legs: [leg()] }), /parlay/i],
    ["an unknown kind", () => ({ stake: 5, kind: "teaser", legs: [leg()] }), /kind/],
    ["a fighter not in the fight", () => ({ stake: 5, legs: [{ ...leg(), fighterId: 999999 }] }), /not in fight/],
    ["a repeated leg", () => ({ stake: 5, kind: "parlay", legs: [leg(), leg()] }), /repeats/],
    ["a bad market", () => ({ stake: 5, legs: [{ ...leg(), market: "props" }] }), /market/],
    ["a probability of 1", () => ({ stake: 5, legs: [leg()], modelProbability: 1 }), /modelProbability/],
    ["an array body", () => [], /object/],
  ])("rejects %s (400)", async (_name, body, message) => {
    const res = await create(body());
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(message);
  });

  it("rejects a leg on a fight that does not exist (404)", async () => {
    const res = await create({ stake: 5, legs: [{ fightId: 999999, selection: "ml:1", odds: 2 }] });
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/fight 999999 not found/);
  });

  it("does not insert anything when validation fails", async () => {
    const before = query<{ n: number }>("SELECT COUNT(*) AS n FROM bet_legs")[0].n;
    await create({ stake: 5, kind: "parlay", legs: [leg(), { fightId: 999999, selection: "ml:1", odds: 2 }] });
    expect(query<{ n: number }>("SELECT COUNT(*) AS n FROM bet_legs")[0].n).toBe(before);
  });
});

describe("auto-settlement on GET /api/bets", () => {
  it("settles won and lost singles from the fight result", async () => {
    const f = decidedFights()[0];
    const won = await create({ stake: 10, legs: [{ fightId: f.id, fighterId: f.winner_id, odds: 2.4 }] });
    const lost = await create({ stake: 10, legs: [{ fightId: f.id, fighterId: loser(f), odds: 1.7 }] });
    // POST settles a bet on a finished fight straight away.
    expect(won.body).toMatchObject({ status: "won", payout: 24, profit: 14 });
    expect(won.body.legs[0].status).toBe("won");
    expect(lost.body).toMatchObject({ status: "lost", payout: 0, profit: -10 });
    expect(won.body.settledAt).not.toBeNull();

    const res = await list();
    expect(res.status).toBe(200);
    const ids = res.body.bets.map((b) => b.id);
    expect(ids).toContain(won.body.id);
    const persisted = query<{ status: string; payout: number }>("SELECT status, payout FROM bets WHERE id = ?", won.body.id)[0];
    expect(persisted).toEqual({ status: "won", payout: 24 });
  });

  it("settles an open bet once the fight gets a result", async () => {
    const f = fight(UPCOMING);
    const res = await create({ stake: 10, legs: [{ fightId: f.id, fighterId: f.fighter_a_id, odds: 3 }] });
    expect(res.body.status).toBe("open");

    exec("UPDATE fights SET winner_id = ?, result_method = 'KO/TKO', result_round = 1, result_time = '1:00' WHERE id = ?", f.fighter_a_id, f.id);
    try {
      const after = await list();
      const bet = after.body.bets.find((b) => b.id === res.body.id)!;
      expect(bet).toMatchObject({ status: "won", payout: 30 });
    } finally {
      exec("UPDATE fights SET winner_id = NULL, result_method = NULL, result_round = NULL, result_time = NULL WHERE id = ?", f.id);
    }
    // A settled bet stays settled even though the result was taken away.
    const again = await list();
    expect(again.body.bets.find((b) => b.id === res.body.id)!.status).toBe("won");
  });

  it("voids moneyline legs on a No Contest and a Draw, and settles a parlay of them as void", async () => {
    const [nc, draw] = [fight(2), fight(3)];
    const res = await create({
      stake: 12,
      legs: [
        { fightId: nc.id, fighterId: nc.fighter_a_id, odds: 2 },
        { fightId: draw.id, fighterId: draw.fighter_b_id, odds: 2.5 },
      ],
    });
    expect(res.body.status).toBe("open");
    exec("UPDATE fights SET result_method = 'No Contest' WHERE id = ?", nc.id);
    exec("UPDATE fights SET result_method = 'Draw', result_round = 3, result_time = '5:00' WHERE id = ?", draw.id);
    try {
      const bet = (await list()).body.bets.find((b) => b.id === res.body.id)!;
      expect(bet.legs.map((l) => l.status)).toEqual(["void", "void"]);
      expect(bet).toMatchObject({ status: "void", payout: 12, profit: 0 });
    } finally {
      exec("UPDATE fights SET result_method = NULL, result_round = NULL, result_time = NULL WHERE id IN (?, ?)", nc.id, draw.id);
    }
  });

  it("pays a parlay with a void leg at the price of the other legs", async () => {
    const f = decidedFights()[1];
    const nc = fight(4);
    const res = await create({
      stake: 10,
      legs: [
        { fightId: f.id, fighterId: f.winner_id, odds: 1.5 },
        { fightId: nc.id, fighterId: nc.fighter_a_id, odds: 4 },
      ],
    });
    expect(res.body.odds).toBe(6);
    exec("UPDATE fights SET result_method = 'No Contest' WHERE id = ?", nc.id);
    try {
      const bet = (await list()).body.bets.find((b) => b.id === res.body.id)!;
      expect(bet).toMatchObject({ status: "won", payout: 15 });
    } finally {
      exec("UPDATE fights SET result_method = NULL WHERE id = ?", nc.id);
    }
  });

  it("loses a parlay when one leg loses while another is still open", async () => {
    const f = decidedFights()[2];
    const res = await create({
      stake: 10,
      legs: [
        { fightId: f.id, fighterId: loser(f), odds: 2 },
        { fightId: UPCOMING, fighterId: fight(UPCOMING).fighter_a_id, odds: 2 },
      ],
    });
    expect(res.body).toMatchObject({ status: "lost", payout: 0 });
    expect(res.body.legs.map((l) => l.status)).toEqual(["lost", "open"]);
  });

  it("marks a pick the grader cannot read as manual and keeps the bet open", async () => {
    const f = decidedFights()[3];
    const res = await create({ stake: 10, legs: [{ fightId: f.id, selection: "Fight of the night bonus", odds: 3 }] });
    expect(res.body.status).toBe("open");
    expect(res.body.legs[0].status).toBe("manual");
  });

  it("grades a promoted three round co-main decided at 5:00 of round 3 as going the distance", async () => {
    // Event 4: fight 31 is the main event (bout_order 10), fight 32 a non-title
    // co-main. The main event falls off the card, so the co-main tops it and
    // is inferred to be five rounds, but it was scheduled for three.
    const before = query<{ bout_order: number; result_method: string; result_round: number; result_time: string }>(
      "SELECT bout_order, result_method, result_round, result_time FROM fights WHERE id = 32"
    )[0];
    exec("UPDATE fights SET bout_order = 99, result_method = 'Decision', result_round = 3, result_time = '5:00' WHERE id = 32");
    try {
      const goes = await create({ stake: 10, legs: [{ fightId: 32, selection: "Fight goes the distance", odds: 1.8 }] });
      expect(goes.body).toMatchObject({ status: "won", payout: 18 });
      const not = await create({ stake: 10, legs: [{ fightId: 32, selection: "Fight does not go the distance", odds: 2 }] });
      expect(not.body).toMatchObject({ status: "lost", payout: 0 });

      // A title bout cannot be decided after three rounds without a technical
      // result, so the same clock there is GRADE IT.
      exec("UPDATE fights SET weight_class = 'Light Heavyweight Title Bout' WHERE id = 32");
      const title = await create({ stake: 10, legs: [{ fightId: 32, selection: "Fight goes the distance", odds: 1.8 }] });
      expect(title.body.status).toBe("open");
      expect(title.body.legs[0].status).toBe("manual");

      // A technical decision (kept in the detail) did not go the distance.
      exec("UPDATE fights SET weight_class = 'Light Heavyweight Bout', result_detail = 'Technical Unanimous' WHERE id = 32");
      const tech = await create({ stake: 10, legs: [{ fightId: 32, selection: "Fight goes the distance", odds: 1.8 }] });
      expect(tech.body).toMatchObject({ status: "lost", payout: 0 });
    } finally {
      exec(
        "UPDATE fights SET bout_order = ?, result_method = ?, result_round = ?, result_time = ?, result_detail = 'Armbar', weight_class = 'Light Heavyweight Bout' WHERE id = 32",
        before.bout_order,
        before.result_method,
        before.result_round,
        before.result_time
      );
    }
  });
});

describe("closing line value", () => {
  it("compares the price taken with the last price before the event start", async () => {
    const f = decidedFights().find((x) => x.event_date < "2026-12-01") ?? decidedFights()[0];
    const sel = `ml:${f.winner_id}`;
    const rows = query<{ odds_decimal: number }>(
      `SELECT o.odds_decimal FROM odds_snapshots o JOIN fights fi ON fi.id = o.fight_id JOIN events e ON e.id = fi.event_id
       WHERE o.fight_id = ? AND o.selection = ? AND o.captured_at < datetime(e.date, '+22 hours')
       ORDER BY o.captured_at DESC, o.id DESC LIMIT 1`,
      f.id,
      sel
    );
    expect(rows).toHaveLength(1);
    const closing = rows[0].odds_decimal;

    // A later price (after the start) must not count as the close.
    exec(
      `INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label, odds_decimal, source, captured_at)
       VALUES (?, 'moneyline', ?, ?, 'late', 1.01, 'manual', datetime(?, '+23 hours'))`,
      f.id,
      sel,
      f.winner_id,
      f.event_date
    );

    const taken = Math.round(closing * 1.1 * 100) / 100;
    const res = await create({ stake: 10, legs: [{ fightId: f.id, selection: sel, odds: taken }] });
    const leg = res.body.legs[0];
    expect(leg.closingOdds).toBe(closing);
    expect(leg.closingFinal).toBe(true);
    expect(leg.clv).toBeCloseTo(taken / closing - 1, 10);
    expect(res.body.clv).toBeCloseTo(taken / closing - 1, 10);
    expect(res.body.clvFinal).toBe(true);
  });

  it("ignores hand-entered prices: CLV is against the last market snapshot", async () => {
    const f = fight(UPCOMING);
    const sel = `ml:${f.fighter_b_id}`;
    const market = query<{ odds_decimal: number }>(
      `SELECT odds_decimal FROM odds_snapshots WHERE fight_id = ? AND selection = ? AND source <> 'manual'
       ORDER BY captured_at DESC, id DESC LIMIT 1`,
      f.id,
      sel
    );
    expect(market).toHaveLength(1);
    const closing = market[0].odds_decimal;
    const taken = 6.0;
    expect(taken).not.toBe(closing);
    // Your own typed price, newer than the market snapshot and equal to the price taken.
    exec(
      `INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label, odds_decimal, source, captured_at)
       VALUES (?, 'moneyline', ?, ?, 'mine', ?, 'manual', datetime('now'))`,
      f.id,
      sel,
      f.fighter_b_id,
      taken
    );
    const res = await create({ stake: 10, legs: [{ fightId: f.id, selection: sel, odds: taken }] });
    const leg = res.body.legs[0];
    expect(leg.closingOdds).toBe(closing);
    expect(leg.clv).not.toBe(0);
    expect(leg.clv).toBeCloseTo(taken / closing - 1, 10);
    expect(res.body.clv).toBeCloseTo(taken / closing - 1, 10);
  });

  it("has no CLV once the bet is void, and leaves it out of the average CLV", async () => {
    const f = decidedFights().find((x) => x.event_date < "2026-12-01") ?? decidedFights()[0];
    const sel = `ml:${f.winner_id}`;
    const res = await create({ stake: 10, legs: [{ fightId: f.id, selection: sel, odds: 9.5 }] });
    expect(res.body.clvFinal).toBe(true);
    expect(res.body.clv).not.toBeNull();
    const before = (await list()).body.summary;
    const voided = await patch(res.body.id, { status: "void" });
    expect(voided.body.status).toBe("void");
    expect(voided.body.clv).toBeNull();
    // The leg keeps its own CLV figure (the card shows it as N/A (VOID)).
    expect(voided.body.legs[0].clv).not.toBeNull();
    const after = (await list()).body;
    expect(after.bets.find((b) => b.id === res.body.id)!.clv).toBeNull();
    expect(after.summary.clvBets).toBe(before.clvBets - 1);
  });

  it("has no CLV when the only prices are hand-entered", async () => {
    const sel = "Wins by DQ in round 7";
    exec(
      `INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label, odds_decimal, source, captured_at)
       VALUES (?, 'other', 'bet:wins by dq in round 7', NULL, ?, 30, 'manual', datetime('now'))`,
      UPCOMING,
      sel
    );
    const res = await create({ stake: 10, legs: [{ fightId: UPCOMING, selection: sel, odds: 30 }] });
    expect(res.body.legs[0].closingOdds).toBeNull();
    expect(res.body.clv).toBeNull();
  });

  it("has no CLV for a selection without prices", async () => {
    const res = await create({ stake: 10, legs: [{ fightId: UPCOMING, selection: "Wins by DQ in round 9", odds: 40 }] });
    expect(res.body.legs[0].closingOdds).toBeNull();
    expect(res.body.clv).toBeNull();
    expect(res.body.clvFinal).toBe(false);
  });
});

describe("GET /api/bets", () => {
  it("filters by status and pages, with a whole-ledger summary and curve", async () => {
    const all = await list("?limit=200");
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(all.body.summary.bets);
    const placed = all.body.bets.map((b) => b.placedAt);
    expect(placed).toEqual([...placed].sort().reverse());

    const won = await list("?status=won");
    expect(won.body.bets.every((b) => b.status === "won")).toBe(true);
    expect(won.body.total).toBe(all.body.summary.won);
    expect(won.body.summary).toEqual(all.body.summary);

    const page = await list("?limit=1&offset=1");
    expect(page.body.bets).toHaveLength(1);
    expect(page.body.bets[0].id).toBe(all.body.bets[1].id);
    expect(page.body).toMatchObject({ limit: 1, offset: 1 });

    const curve = all.body.curve;
    expect(curve.length).toBe(all.body.summary.won + all.body.summary.lost + all.body.summary.void);
    expect(curve.at(-1)!.cumulative).toBeCloseTo(all.body.summary.profit, 2);
  });

  it.each(["?status=pending", "?limit=0", "?limit=201", "?offset=-1", "?limit=abc"])("rejects %s (400)", async (q) => {
    expect((await list(q)).status).toBe(400);
  });
});

describe("PATCH /api/bets/[id]", () => {
  async function openBet() {
    const f = fight(UPCOMING);
    return (await create({ stake: 20, legs: [{ fightId: f.id, fighterId: f.fighter_b_id, odds: 2.5 }] })).body;
  }

  it("settles an open bet by hand as won, then reopens it", async () => {
    const bet = await openBet();
    const res = await patch(bet.id, { status: "won" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "won", payout: 50, profit: 30 });
    expect(res.body.legs[0].status).toBe("won");
    expect(res.body.settledAt).not.toBeNull();

    // Reopening re-grades from the fight result: still no result, so open.
    const reopened = await patch(bet.id, { status: "open" });
    expect(reopened.body).toMatchObject({ status: "open", payout: null, settledAt: null });
    expect(reopened.body.legs[0].status).toBe("open");
  });

  it("settles by hand as lost and void", async () => {
    const a = await openBet();
    expect((await patch(a.id, { status: "lost" })).body).toMatchObject({ status: "lost", payout: 0 });
    const b = await openBet();
    const v = await patch(b.id, { status: "void" });
    expect(v.body).toMatchObject({ status: "void", payout: 20 });
    expect(v.body.legs[0].status).toBe("void");
  });

  it("edits and clears the note", async () => {
    const bet = await openBet();
    expect((await patch(bet.id, { note: "hedged later" })).body.note).toBe("hedged later");
    expect((await patch(bet.id, { note: null })).body.note).toBeNull();
    expect((await patch(bet.id, { note: "x" })).body.status).toBe("open");
  });

  it("marks a manual leg and settles the bet from its legs", async () => {
    const f = decidedFights()[4];
    const bet = (await create({ stake: 10, legs: [{ fightId: f.id, selection: "Performance bonus", odds: 4 }] })).body;
    expect(bet.legs[0].status).toBe("manual");
    const res = await patch(bet.id, { legs: [{ id: bet.legs[0].id, status: "won" }] });
    expect(res.body).toMatchObject({ status: "won", payout: 40 });
    // The user's mark survives the next grading pass.
    const listed = (await list("?limit=200")).body.bets.find((b) => b.id === bet.id)!;
    expect(listed.legs[0].status).toBe("won");
  });

  it("settles a parlay with a hand-voided leg at the stake times the other legs' prices", async () => {
    const [a, b] = [decidedFights()[6], decidedFights()[7]];
    const bet = (
      await create({
        stake: 10,
        legs: [
          { fightId: a.id, fighterId: a.winner_id, odds: 1.8 },
          { fightId: b.id, selection: "Fighter lands a spinning back fist", odds: 5 },
        ],
      })
    ).body;
    expect(bet.status).toBe("open");
    expect(bet.legs.map((l) => l.status)).toEqual(["won", "manual"]);
    const res = await patch(bet.id, { legs: [{ id: bet.legs[1].id, status: "void" }] });
    expect(res.body).toMatchObject({ status: "won", payout: 18 });
    expect(res.body.legs.map((l) => l.status)).toEqual(["won", "void"]);
    // The void mark survives the next grading pass.
    const listed = (await list("?limit=200")).body.bets.find((x) => x.id === bet.id)!;
    expect(listed).toMatchObject({ status: "won", payout: 18 });
  });

  it("reopening clears a hand grade: a GRADE IT leg asks again, an auto leg re-grades", async () => {
    const f = decidedFights()[5];
    const bet = (await create({ stake: 10, legs: [{ fightId: f.id, selection: "Fighter lands a spinning back fist", odds: 3 }] })).body;
    expect(bet.legs[0].status).toBe("manual");
    const graded = await patch(bet.id, { legs: [{ id: bet.legs[0].id, status: "won" }] });
    expect(graded.body).toMatchObject({ status: "won", payout: 30 });

    const reopened = await patch(bet.id, { status: "open" });
    expect(reopened.body).toMatchObject({ status: "open", payout: null, settledAt: null });
    expect(reopened.body.legs[0].status).toBe("manual");
    // Still open (and still GRADE IT) after the next grading pass.
    const listed = (await list("?limit=200")).body.bets.find((b) => b.id === bet.id)!;
    expect(listed.status).toBe("open");
    expect(listed.legs[0].status).toBe("manual");

    // A hand-voided moneyline leg on a decided fight re-grades from the result.
    const ml = (await create({ stake: 10, legs: [{ fightId: f.id, fighterId: f.winner_id, odds: 2 }] })).body;
    expect(ml.status).toBe("won");
    expect((await patch(ml.id, { status: "void" })).body).toMatchObject({ status: "void", payout: 10 });
    const back = await patch(ml.id, { status: "open" });
    expect(back.body).toMatchObject({ status: "won", payout: 20 });
    expect(back.body.legs[0].status).toBe("won");
  });

  it.each([
    [{}, /Nothing to update/],
    [{ status: "pending" }, /status/],
    [{ note: 5 }, /note/],
    [{ note: "x".repeat(501) }, /too long/],
    [{ legs: [{ id: 999999, status: "won" }] }, /not part of this bet/],
    [{ legs: [] }, /legs/],
    [{ stake: 100 }, /Unknown field/],
  ])("rejects %j (400)", async (body, message) => {
    const bet = await openBet();
    const res = await patch(bet.id, body);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(message);
  });

  it("returns 404 for a missing bet and 400 for a bad id", async () => {
    expect((await patch(999999, { status: "won" })).status).toBe(404);
    expect((await patch("abc", { status: "won" })).status).toBe(400);
  });

  it("refuses cross-origin, non-JSON and oversized requests", async () => {
    const bet = await openBet();
    expect((await patch(bet.id, { status: "won" }, { origin: "https://evil.example" })).status).toBe(403);
    const { PATCH } = await itemRoute();
    const text = await callRoute(PATCH, `/api/bets/${bet.id}`, { id: String(bet.id) }, {
      method: "PATCH",
      headers: { "content-type": "text/plain" },
      body: "{}",
    });
    expect(text.status).toBe(415);
    expect((await patch(bet.id, { note: "x".repeat(5000) })).status).toBe(413);
  });
});

describe("DELETE /api/bets/[id]", () => {
  it("deletes a bet and its legs", async () => {
    const bet = (
      await create({
        stake: 5,
        legs: [
          { fightId: UPCOMING, fighterId: fight(UPCOMING).fighter_a_id, odds: 2 },
          { fightId: 13, fighterId: fight(13).fighter_a_id, odds: 2 },
        ],
      })
    ).body;
    const res = await remove(bet.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: bet.id });
    expect(query<{ n: number }>("SELECT COUNT(*) AS n FROM bet_legs WHERE bet_id = ?", bet.id)[0].n).toBe(0);
    expect((await remove(bet.id)).status).toBe(404);
  });

  it("refuses cross-origin requests and bad ids", async () => {
    const bet = (await create({ stake: 5, legs: [{ fightId: UPCOMING, fighterId: fight(UPCOMING).fighter_a_id, odds: 2 }] })).body;
    expect((await remove(bet.id, { origin: "https://evil.example" })).status).toBe(403);
    expect((await remove("0")).status).toBe(400);
    expect((await remove(bet.id)).status).toBe(200);
  });
});
