/**
 * Server side of the bet ledger: reads and writes `bets` and `bet_legs`
 * (database/migrations/0005_bets.sql), settles open bets from fight results
 * and attaches closing prices for CLV. The maths lives in bets.ts.
 */

import type Database from "better-sqlite3";
import {
  BET_KINDS,
  BET_MARKETS,
  BET_STATUSES,
  MAX_LEGS,
  MAX_STAKE,
  bankrollCurve,
  betClv,
  cents,
  clv,
  legStatusFromGrade,
  manualPayout,
  marketFor,
  settle,
  sqliteToIso,
  summarize,
  type BetKind,
  type BetLegView,
  type BetMarket,
  type BetStatus,
  type BetView,
  type BetsResponse,
  type LegStatus,
} from "./bets";
import { EVENT_START_OFFSET } from "./eventDates";
import { MAX_DECIMAL, MIN_DECIMAL, normalizeSelection, parseOddsInput } from "./odds";
import { gradeLeg, resultKind, scheduledRoundsSql, titleBoutSql, type FightResult } from "./parlay";

/* ---------- settlement ---------- */

interface GradeRow {
  leg_id: number;
  bet_id: number;
  stake: number;
  leg_status: LegStatus;
  selection: string;
  label: string;
  odds_decimal: number;
  fight_id: number | null;
  fighter_a_id: number | null;
  fighter_a_name: string | null;
  fighter_b_id: number | null;
  fighter_b_name: string | null;
  winner_id: number | null;
  result_method: string | null;
  result_round: number | null;
  result_time: string | null;
  result_detail: string | null;
  scheduled_rounds: number | null;
  title_bout: number | null;
}

/** The fight result a leg is graded against, or null when the fight is gone. */
function resultOf(r: GradeRow): FightResult | null {
  if (r.fight_id === null || r.fighter_a_id === null || r.fighter_b_id === null) return null;
  const noWinner = r.result_method !== null && resultKind(r.result_method) !== "win";
  const final = r.winner_id !== null || noWinner;
  return {
    fightId: r.fight_id,
    fighterAId: r.fighter_a_id,
    fighterAName: r.fighter_a_name ?? "",
    fighterBId: r.fighter_b_id,
    fighterBName: r.fighter_b_name ?? "",
    scheduledRounds: r.scheduled_rounds,
    titleBout: r.title_bout === null ? null : r.title_bout === 1,
    winnerId: r.winner_id,
    resultMethod: final ? r.result_method : null,
    resultRound: final ? r.result_round : null,
    resultTime: final ? r.result_time : null,
    resultDetail: final ? r.result_detail : null,
    status: final ? "final" : "pending",
  };
}

/**
 * The pick a leg backs, as gradeLeg reads it: a moneyline selection
 * `ml:<id>` becomes the market id `ml-<id>`; any other selection is graded
 * from its normalized text (`bet:<text>`), which parsePick folds anyway.
 */
function pickRef(selection: string, label: string) {
  const ml = /^ml:(\d+)$/.exec(selection);
  if (ml) return { marketId: `ml-${ml[1]}`, label };
  return { marketId: null, label: selection.startsWith("bet:") ? selection.slice(4) : label };
}

/** Grades one leg; a leg whose fight no longer exists is void. */
export function gradeStoredLeg(
  selection: string,
  label: string,
  stored: LegStatus,
  result: FightResult | null
): LegStatus {
  if (result === null) return "void";
  return legStatusFromGrade(gradeLeg(pickRef(selection, label), result), stored);
}

/**
 * Re-grades every leg of every open bet against the fight results and
 * settles bets whose legs are all decided. Bets already settled (by this or
 * by hand) are left alone. Returns the number of bets settled.
 */
export function refreshOpenBets(db: Database.Database, betId?: number): number {
  const rows = db
    .prepare(
      `SELECT l.id AS leg_id, l.bet_id, b.stake, l.status AS leg_status, l.selection, l.label,
         l.odds_decimal, f.id AS fight_id, f.fighter_a_id, fa.name AS fighter_a_name,
         f.fighter_b_id, fb.name AS fighter_b_name, f.winner_id, f.result_method,
         f.result_round, f.result_time, f.result_detail,
         CASE WHEN f.id IS NULL THEN NULL ELSE ${scheduledRoundsSql("f")} END AS scheduled_rounds,
         CASE WHEN f.id IS NULL THEN NULL ELSE ${titleBoutSql("f")} END AS title_bout
       FROM bet_legs l
       JOIN bets b ON b.id = l.bet_id
       LEFT JOIN fights f ON f.id = l.fight_id
       LEFT JOIN fighters fa ON fa.id = f.fighter_a_id
       LEFT JOIN fighters fb ON fb.id = f.fighter_b_id
       WHERE b.status = 'open' AND (@betId IS NULL OR b.id = @betId)
       ORDER BY l.bet_id, l.id`
    )
    .all({ betId: betId ?? null }) as GradeRow[];
  if (rows.length === 0) return 0;

  const byBet = new Map<number, GradeRow[]>();
  for (const r of rows) {
    const list = byBet.get(r.bet_id);
    if (list) list.push(r);
    else byBet.set(r.bet_id, [r]);
  }

  const setLeg = db.prepare("UPDATE bet_legs SET status = ? WHERE id = ?");
  const setBet = db.prepare(
    "UPDATE bets SET status = ?, payout = ?, settled_at = datetime('now') WHERE id = ? AND status = 'open'"
  );
  let settled = 0;
  db.transaction(() => {
    for (const [id, legs] of byBet) {
      const graded = legs.map((r) => {
        const status = gradeStoredLeg(r.selection, r.label, r.leg_status, resultOf(r));
        if (status !== r.leg_status) setLeg.run(status, r.leg_id);
        return { status, odds: r.odds_decimal };
      });
      const s = settle(legs[0].stake, graded);
      if (s.status !== "open") {
        setBet.run(s.status, s.payout, id);
        settled++;
      }
    }
  })();
  return settled;
}

/* ---------- reading ---------- */

interface BetRow {
  id: number;
  placed_at: string;
  kind: BetKind;
  stake: number;
  odds_decimal: number;
  model_probability: number | null;
  status: BetStatus;
  settled_at: string | null;
  payout: number | null;
  note: string | null;
  book: string | null;
}

interface LegRow {
  id: number;
  bet_id: number;
  fight_id: number;
  market: BetMarket;
  selection: string;
  label: string;
  odds_decimal: number;
  status: LegStatus;
  event_id: number | null;
  event_name: string | null;
  event_date: string | null;
  fighter_a: string | null;
  fighter_b: string | null;
  closing: number | null;
  closing_final: number | null;
}

const LEGS_SQL = `SELECT l.id, l.bet_id, l.fight_id, l.market, l.selection, l.label, l.odds_decimal, l.status,
    e.id AS event_id, e.name AS event_name, NULLIF(e.date, '') AS event_date,
    fa.name AS fighter_a, fb.name AS fighter_b,
    (SELECT o.odds_decimal FROM odds_snapshots o
      WHERE o.fight_id = l.fight_id AND o.selection = l.selection
        AND o.source <> 'manual'
        AND o.captured_at < datetime(e.date, @offset)
      ORDER BY o.captured_at DESC, o.id DESC LIMIT 1) AS closing,
    datetime('now') >= datetime(e.date, @offset) AS closing_final
  FROM bet_legs l
  LEFT JOIN fights f ON f.id = l.fight_id
  LEFT JOIN events e ON e.id = f.event_id
  LEFT JOIN fighters fa ON fa.id = f.fighter_a_id
  LEFT JOIN fighters fb ON fb.id = f.fighter_b_id`;

function toLegView(r: LegRow): BetLegView {
  return {
    id: r.id,
    fightId: r.fight_id,
    eventId: r.event_id,
    eventName: r.event_name,
    eventDate: r.event_date,
    matchup: r.fighter_a && r.fighter_b ? `${r.fighter_a} vs ${r.fighter_b}` : null,
    market: r.market,
    selection: r.selection,
    label: r.label,
    odds: r.odds_decimal,
    status: r.status,
    closingOdds: r.closing,
    closingFinal: r.closing_final === 1,
    clv: clv(r.odds_decimal, r.closing),
  };
}

function toBetView(b: BetRow, legs: BetLegView[]): BetView {
  const settledPayout = b.status === "open" ? null : b.payout ?? 0;
  const active = legs.filter((l) => l.status !== "void");
  return {
    id: b.id,
    placedAt: sqliteToIso(b.placed_at),
    kind: b.kind,
    stake: b.stake,
    odds: b.odds_decimal,
    modelProbability: b.model_probability,
    status: b.status,
    settledAt: b.settled_at ? sqliteToIso(b.settled_at) : null,
    payout: settledPayout,
    profit: settledPayout === null ? null : cents(settledPayout - b.stake),
    note: b.note,
    book: b.book,
    // A void bet has no CLV, whatever its legs' prices (the card shows N/A · VOID).
    clv:
      b.status === "void"
        ? null
        : betClv(legs.map((l) => ({ status: l.status, odds: l.odds, closingOdds: l.closingOdds }))),
    clvFinal: active.length > 0 && active.every((l) => l.closingFinal),
    legs,
  };
}

/** Every bet, newest first, with legs and closing prices. */
export function loadAllBets(db: Database.Database): BetView[] {
  const bets = db.prepare("SELECT * FROM bets ORDER BY placed_at DESC, id DESC").all() as BetRow[];
  const legs = db.prepare(`${LEGS_SQL} ORDER BY l.bet_id, l.id`).all({ offset: EVENT_START_OFFSET }) as LegRow[];
  const byBet = new Map<number, BetLegView[]>();
  for (const l of legs) {
    const list = byBet.get(l.bet_id);
    if (list) list.push(toLegView(l));
    else byBet.set(l.bet_id, [toLegView(l)]);
  }
  return bets.map((b) => toBetView(b, byBet.get(b.id) ?? []));
}

/** One bet with legs and closing prices, or null. */
export function loadBet(db: Database.Database, id: number): BetView | null {
  const bet = db.prepare("SELECT * FROM bets WHERE id = ?").get(id) as BetRow | undefined;
  if (!bet) return null;
  const legs = db
    .prepare(`${LEGS_SQL} WHERE l.bet_id = @id ORDER BY l.id`)
    .all({ offset: EVENT_START_OFFSET, id }) as LegRow[];
  return toBetView(bet, legs.map(toLegView));
}

/** GET /api/bets: settles what it can, then lists (filtered, paged) with the summary and curve. */
export function listBets(
  db: Database.Database,
  { status, limit, offset }: { status?: BetStatus; limit: number; offset: number }
): BetsResponse {
  refreshOpenBets(db);
  const all = loadAllBets(db);
  const matching = status ? all.filter((b) => b.status === status) : all;
  return {
    bets: matching.slice(offset, offset + limit),
    total: matching.length,
    limit,
    offset,
    summary: summarize(all),
    curve: bankrollCurve(all),
  };
}

/* ---------- validation ---------- */

export type Validated<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

const MAX_LABEL = 120;
const MAX_SELECTION = 200;
const MAX_NOTE = 500;
const MAX_BOOK = 60;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function bad<T>(message: string, status = 400): Validated<T> {
  return { ok: false, status, message };
}

function positiveInt(v: unknown): number | null {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null;
}

/** Optional trimmed string (whitespace collapsed); "" and null become null. */
function optionalText(v: unknown, key: string, max: number): Validated<string | null> {
  if (v === undefined || v === null) return { ok: true, value: null };
  if (typeof v !== "string") return bad(`${key} must be a string`);
  const t = v.trim().replace(/\s+/g, " ");
  if (t.length > max) return bad(`${key} is too long (max ${max} characters)`);
  return { ok: true, value: t === "" ? null : t };
}

/** A price: decimal number, or text such as "+150" or "2.5". */
export function parsePrice(v: unknown): number | null {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    const d = Math.round(v * 10000) / 10000;
    return d >= MIN_DECIMAL && d <= MAX_DECIMAL ? d : null;
  }
  if (typeof v === "string") return parseOddsInput(v)?.decimal ?? null;
  return null;
}

/** A stake in currency: positive, at most MAX_STAKE, rounded to cents. */
export function parseStakeValue(v: unknown): number | null {
  let n: number;
  if (typeof v === "number") n = v;
  else if (typeof v === "string" && /^\s*\$?\d[\d,]*(\.\d+)?\s*$/.test(v)) n = Number(v.replace(/[$,\s]/g, ""));
  else return null;
  if (!Number.isFinite(n)) return null;
  const c = cents(n);
  return c > 0 && c <= MAX_STAKE ? c : null;
}

export interface NewLeg {
  fightId: number;
  market: BetMarket;
  selection: string;
  label: string;
  odds: number;
}

export interface NewBet {
  kind: BetKind;
  stake: number;
  odds: number;
  modelProbability: number | null;
  note: string | null;
  book: string | null;
  legs: NewLeg[];
}

interface FightSidesRow {
  id: number;
  fighter_a_id: number;
  fighter_b_id: number;
  a_name: string;
  b_name: string;
}

/**
 * Validates a POST /api/bets body:
 *
 *   { stake, legs: [{ fightId, odds, selection? | fighterId?, market?, label? }],
 *     kind?, modelProbability?, note?, book? }
 *
 * `selection` is `ml:<fighterId>`, `bet:<pick>` or free pick text (normalized
 * as odds_snapshots keys are). Prices are decimal (1.01 to 1001) or American
 * text. `kind`, when given, must match the number of legs. Fights must exist
 * (404 otherwise) and a moneyline fighter must be in its fight.
 */
export function validateNewBet(db: Database.Database, body: unknown): Validated<NewBet> {
  if (!isRecord(body)) return bad("Body must be a JSON object");

  const stake = parseStakeValue(body.stake);
  if (stake === null) return bad(`stake must be a positive amount up to ${MAX_STAKE}`);

  if (!Array.isArray(body.legs) || body.legs.length === 0) return bad("legs must be a non-empty array");
  if (body.legs.length > MAX_LEGS) return bad(`Too many legs (max ${MAX_LEGS})`);

  let kind: BetKind = body.legs.length === 1 ? "single" : "parlay";
  if (body.kind !== undefined && body.kind !== null) {
    if (typeof body.kind !== "string" || !(BET_KINDS as readonly string[]).includes(body.kind)) {
      return bad(`kind must be one of: ${BET_KINDS.join(", ")}`);
    }
    if (body.kind !== kind) {
      return bad(body.kind === "single" ? "A single bet has exactly one leg" : "A parlay needs at least two legs");
    }
    kind = body.kind as BetKind;
  }

  let modelProbability: number | null = null;
  if (body.modelProbability !== undefined && body.modelProbability !== null) {
    const p = body.modelProbability;
    if (typeof p !== "number" || !Number.isFinite(p) || p <= 0 || p >= 1) {
      return bad("modelProbability must be a number between 0 and 1");
    }
    modelProbability = p;
  }

  const note = optionalText(body.note, "note", MAX_NOTE);
  if (!note.ok) return note;
  const book = optionalText(body.book, "book", MAX_BOOK);
  if (!book.ok) return book;

  const fightStmt = db.prepare(
    `SELECT f.id, f.fighter_a_id, f.fighter_b_id, fa.name AS a_name, fb.name AS b_name
     FROM fights f JOIN fighters fa ON fa.id = f.fighter_a_id JOIN fighters fb ON fb.id = f.fighter_b_id
     WHERE f.id = ?`
  );

  const legs: NewLeg[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of (body.legs as unknown[]).entries()) {
    const n = i + 1;
    if (!isRecord(raw)) return bad(`leg ${n} must be an object`);
    const fightId = positiveInt(raw.fightId);
    if (fightId === null) return bad(`leg ${n}: fightId must be a positive integer`);
    const odds = parsePrice(raw.odds);
    if (odds === null) {
      return bad(`leg ${n}: odds must be a decimal price from ${MIN_DECIMAL} to ${MAX_DECIMAL} or American odds such as +150`);
    }
    if (raw.market !== undefined && raw.market !== null) {
      if (typeof raw.market !== "string" || !(BET_MARKETS as readonly string[]).includes(raw.market)) {
        return bad(`leg ${n}: market must be one of: ${BET_MARKETS.join(", ")}`);
      }
    }
    const selIn = optionalText(raw.selection, `leg ${n}: selection`, MAX_SELECTION);
    if (!selIn.ok) return selIn;
    const labelIn = optionalText(raw.label, `leg ${n}: label`, MAX_LABEL);
    if (!labelIn.ok) return labelIn;
    let fighterId: number | null = null;
    if (raw.fighterId !== undefined && raw.fighterId !== null) {
      fighterId = positiveInt(raw.fighterId);
      if (fighterId === null) return bad(`leg ${n}: fighterId must be a positive integer`);
    }

    const fight = fightStmt.get(fightId) as FightSidesRow | undefined;
    if (!fight) return bad(`leg ${n}: fight ${fightId} not found`, 404);

    let selection: string;
    let label: string;
    const rawSel = selIn.value;
    if (rawSel === null || /^ml:/i.test(rawSel)) {
      if (rawSel !== null) {
        const m = /^ml:([1-9]\d*)$/i.exec(rawSel);
        if (!m) return bad(`leg ${n}: selection must be ml:<fighterId> or a pick`);
        const id = Number(m[1]);
        if (fighterId !== null && fighterId !== id) return bad(`leg ${n}: selection does not match fighterId`);
        fighterId = id;
      }
      if (fighterId === null) return bad(`leg ${n}: selection or fighterId is required`);
      if (fighterId !== fight.fighter_a_id && fighterId !== fight.fighter_b_id) {
        return bad(`leg ${n}: fighter ${fighterId} is not in fight ${fightId}`);
      }
      selection = `ml:${fighterId}`;
      label = labelIn.value ?? (fighterId === fight.fighter_a_id ? fight.a_name : fight.b_name);
    } else {
      const text = rawSel.replace(/^bet:/i, "");
      selection = normalizeSelection(text);
      if (selection === "bet:") return bad(`leg ${n}: selection is empty`);
      label = labelIn.value ?? text.trim().replace(/[.!]+$/, "").trim();
    }

    const key = `${fightId}|${selection}`;
    if (seen.has(key)) return bad(`leg ${n} repeats an earlier leg`);
    seen.add(key);
    legs.push({ fightId, market: marketFor(selection, raw.market as string | undefined), selection, label, odds });
  }

  const combined = Math.round(legs.reduce((p, l) => p * l.odds, 1) * 10000) / 10000;
  return {
    ok: true,
    value: { kind, stake, odds: combined, modelProbability, note: note.value, book: book.value, legs },
  };
}

/** Inserts a validated bet; returns its id. */
export function insertBet(db: Database.Database, bet: NewBet): number {
  const insertBetStmt = db.prepare(
    `INSERT INTO bets (kind, stake, odds_decimal, model_probability, note, book)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  const insertLeg = db.prepare(
    `INSERT INTO bet_legs (bet_id, fight_id, market, selection, label, odds_decimal)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  return db.transaction(() => {
    const id = Number(
      insertBetStmt.run(bet.kind, bet.stake, bet.odds, bet.modelProbability, bet.note, bet.book).lastInsertRowid
    );
    for (const l of bet.legs) insertLeg.run(id, l.fightId, l.market, l.selection, l.label, l.odds);
    return id;
  })();
}

/* ---------- updates ---------- */

export type LegMark = "open" | "won" | "lost" | "void";
const LEG_MARKS: readonly LegMark[] = ["open", "won", "lost", "void"];

export interface BetPatch {
  status?: BetStatus;
  note?: string | null;
  legs?: { id: number; status: LegMark }[];
}

/**
 * Validates a PATCH /api/bets/[id] body: `{ status?, note?, legs? }` where
 * status is open, won, lost or void (open reopens a settled bet for
 * re-grading), note is text or null, and legs is `[{ id, status }]` to mark
 * legs of this bet by hand (typically MANUAL ones).
 */
export function validatePatch(body: unknown, legIds: readonly number[]): Validated<BetPatch> {
  if (!isRecord(body)) return bad("Body must be a JSON object");
  const unknown = Object.keys(body).filter((k) => !["status", "note", "legs"].includes(k));
  if (unknown.length) return bad(`Unknown field: ${unknown[0].slice(0, 32)}`);
  const patch: BetPatch = {};

  if (body.status !== undefined) {
    if (typeof body.status !== "string" || !(BET_STATUSES as readonly string[]).includes(body.status)) {
      return bad(`status must be one of: ${BET_STATUSES.join(", ")}`);
    }
    patch.status = body.status as BetStatus;
  }
  if (body.note !== undefined) {
    const note = optionalText(body.note, "note", MAX_NOTE);
    if (!note.ok) return note;
    patch.note = note.value;
  }
  if (body.legs !== undefined) {
    if (!Array.isArray(body.legs) || body.legs.length === 0 || body.legs.length > MAX_LEGS) {
      return bad(`legs must be an array of 1 to ${MAX_LEGS} { id, status } entries`);
    }
    const legs: { id: number; status: LegMark }[] = [];
    for (const raw of body.legs as unknown[]) {
      if (!isRecord(raw)) return bad("Each leg must be an object");
      const id = positiveInt(raw.id);
      if (id === null) return bad("leg id must be a positive integer");
      if (!legIds.includes(id)) return bad(`leg ${id} is not part of this bet`);
      if (typeof raw.status !== "string" || !(LEG_MARKS as readonly string[]).includes(raw.status)) {
        return bad(`leg status must be one of: ${LEG_MARKS.join(", ")}`);
      }
      legs.push({ id, status: raw.status as LegMark });
    }
    patch.legs = legs;
  }
  if (patch.status === undefined && patch.note === undefined && patch.legs === undefined) {
    return bad("Nothing to update (send status, note or legs)");
  }
  return { ok: true, value: patch };
}

/**
 * Applies a validated patch in one transaction:
 *
 * - legs: their statuses are set; without a bet status the bet is then
 *   re-settled from its legs (and may reopen).
 * - status won or void: legs still open or MANUAL take that status, and
 *   the payout follows manualPayout(). lost keeps the legs as they are.
 * - status open: payout and settled_at are cleared and every leg goes back
 *   to open (before any leg marks in the same patch), so the next grading
 *   pass re-grades the legs from the fight results and a leg the grader
 *   cannot read shows GRADE IT again instead of keeping the hand grade.
 * - note: replaced (null clears it).
 */
export function applyPatch(db: Database.Database, id: number, patch: BetPatch): void {
  db.transaction(() => {
    if (patch.status === "open") db.prepare("UPDATE bet_legs SET status = 'open' WHERE bet_id = ?").run(id);
    const setLeg = db.prepare("UPDATE bet_legs SET status = ? WHERE id = ? AND bet_id = ?");
    for (const l of patch.legs ?? []) setLeg.run(l.status, l.id, id);

    const bet = db.prepare("SELECT stake FROM bets WHERE id = ?").get(id) as { stake: number };
    const legs = () =>
      db.prepare("SELECT status, odds_decimal AS odds FROM bet_legs WHERE bet_id = ? ORDER BY id").all(id) as {
        status: LegStatus;
        odds: number;
      }[];

    let status: BetStatus | undefined = patch.status;
    let payout: number | null = null;
    if (status === "won" || status === "void") {
      db.prepare("UPDATE bet_legs SET status = ? WHERE bet_id = ? AND status IN ('open', 'manual')").run(status, id);
    }
    if (status !== undefined) {
      payout = manualPayout(status, bet.stake, legs());
    } else if (patch.legs) {
      const s = settle(bet.stake, legs());
      status = s.status;
      payout = s.payout;
    }
    if (status !== undefined) {
      db.prepare(
        `UPDATE bets SET status = ?, payout = ?,
           settled_at = CASE WHEN ? = 'open' THEN NULL ELSE COALESCE(CASE WHEN status = ? THEN settled_at END, datetime('now')) END
         WHERE id = ?`
      ).run(status, payout, status, status, id);
    }
    if (patch.note !== undefined) db.prepare("UPDATE bets SET note = ? WHERE id = ?").run(patch.note, id);
  })();
}

/** Deletes a bet and its legs; false when it does not exist. */
export function deleteBet(db: Database.Database, id: number): boolean {
  return db.transaction(() => {
    db.prepare("DELETE FROM bet_legs WHERE bet_id = ?").run(id);
    return db.prepare("DELETE FROM bets WHERE id = ?").run(id).changes > 0;
  })();
}

/** Leg ids of a bet, or null when the bet does not exist. */
export function betLegIds(db: Database.Database, id: number): number[] | null {
  const bet = db.prepare("SELECT id FROM bets WHERE id = ?").get(id);
  if (!bet) return null;
  return (db.prepare("SELECT id FROM bet_legs WHERE bet_id = ? ORDER BY id").all(id) as { id: number }[]).map(
    (r) => r.id
  );
}
