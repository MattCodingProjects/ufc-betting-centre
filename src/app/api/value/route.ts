import { getDb } from "@/lib/db";
import { intParam, jsonOk, withErrorHandling } from "@/lib/api";
import { EVENT_IS_CURRENT, currentEventsOrderSql } from "@/lib/eventDates";
import { assess, isValueSpot, normalizeSelection, type PriceQuote } from "@/lib/odds";
import { parsePick } from "@/lib/parlay";

/**
 * GET /api/value?limit=5: the best expected-value spots on current
 * (upcoming) cards, across
 *
 * - moneyline sides: AI model probability for the fighter vs the latest
 *   moneyline price, fair probability de-vigged against the other side's
 *   latest price only when devigBlocker() in src/lib/odds.ts allows it
 *   (same source and book, captured within an hour, non-negative margin;
 *   the fight page rule, via assess());
 * - priced recommended bets: the bet's confidence vs the latest price of
 *   its selection (`bet:<normalized pick>`), vig not removed. A bet that is
 *   a plain moneyline ("X to win") is X's moneyline: when X has an `ml:`
 *   spot it is left out, so each side is counted once (the moneyline spot
 *   is kept); when X's moneyline is priced but has no AI probability, the
 *   bet is priced from it with the bet's confidence (selection `ml:<id>`),
 *   as its card on the fight page is.
 *
 * Settled fights (a winner or a result method) and spots without a model
 * probability or a price are left out. `spots` holds only positive-EV spots,
 * best EV first, ties by edge, then by fight and selection for a stable
 * order; `total` counts them before the limit (up to MAX_LIMIT, enough for
 * the /value page to list every spot). `eventCounts` maps each current event
 * id to its value spots: spots with positive EV whose edge, shown in whole
 * points, is +2 or more (isValueSpot() in src/lib/odds.ts).
 */

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 500;

export type ValueSpotKind = "moneyline" | "bet";

export interface ValueSpot {
  kind: ValueSpotKind;
  /** odds_snapshots selection key: 'ml:<fighterId>' or 'bet:<normalized pick>'. */
  selection: string;
  /** Fighter name for a moneyline side, the pick text for a bet. */
  label: string;
  /** recommended_bets.bet_type for bets, 'moneyline' for sides. */
  betType: string;
  fighterId: number | null;
  fightId: number;
  eventId: number;
  eventName: string;
  eventDate: string | null;
  fighterAName: string;
  fighterBName: string;
  /** Model probability (AI confidence). */
  modelProb: number;
  /** Latest decimal price. */
  price: number;
  /** Latest price of the other moneyline side, null for bets or when unpriced. */
  opposingPrice: number | null;
  /** The other moneyline side's latest price with its source, book and time, null when opposingPrice is. */
  opposing: PriceQuote | null;
  /** Market fair probability. */
  fairProb: number;
  devigged: boolean;
  edge: number;
  /** Expected profit per unit staked. */
  ev: number;
  /** Expected profit per $100 staked, rounded to cents. */
  evPer100: number;
  source: string;
  book: string | null;
  /** ISO 8601 UTC. */
  capturedAt: string;
}

export interface ValueResponse {
  spots: ValueSpot[];
  total: number;
  eventCounts: Record<string, number>;
}

interface FightInfo {
  fight_id: number;
  event_id: number;
  event_name: string;
  event_date: string | null;
  fighter_a_id: number;
  fighter_b_id: number;
  fighter_a_name: string;
  fighter_b_name: string;
}

interface PriceRow {
  fight_id: number;
  selection: string;
  odds_decimal: number;
  source: string;
  book: string | null;
  captured_at: string;
}

interface AiRow {
  fight_id: number;
  picked_fighter_id: number;
  confidence: number;
}

interface BetRow {
  id: number;
  fight_id: number;
  bet_type: string;
  pick: string;
  confidence: number;
}

/** Sizing for assess(): only the market view (fair probability, edge, EV) is used here. */
const NO_SIZING = { bankroll: 0, kellyFraction: 0, maxStakePct: 0 };

/** SQLite datetime text ("YYYY-MM-DD HH:MM:SS", UTC) to ISO 8601 with Z. */
function toIso(sqliteUtc: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?Z?$/.exec(sqliteUtc);
  return m ? `${m[1]}T${m[2]}${m[3] ?? ""}Z` : sqliteUtc;
}

function quoteOf(p: PriceRow): PriceQuote {
  return { odds: p.odds_decimal, source: p.source, book: p.book, capturedAt: toIso(p.captured_at) };
}

const UNSETTLED_CURRENT = `${EVENT_IS_CURRENT} AND f.winner_id IS NULL AND f.result_method IS NULL`;

async function getValue(request: Request) {
  const limitParam = intParam(request, "limit", { defaultValue: DEFAULT_LIMIT, min: 1, max: MAX_LIMIT });
  if (!limitParam.ok) return limitParam.response;
  const limit = limitParam.value;

  const db = getDb();

  const fights = db
    .prepare(
      `SELECT f.id AS fight_id, e.id AS event_id, e.name AS event_name, e.date AS event_date,
              f.fighter_a_id, f.fighter_b_id, fa.name AS fighter_a_name, fb.name AS fighter_b_name
       FROM fights f
       JOIN events e ON e.id = f.event_id
       JOIN fighters fa ON fa.id = f.fighter_a_id
       JOIN fighters fb ON fb.id = f.fighter_b_id
       WHERE ${UNSETTLED_CURRENT}
       ORDER BY ${currentEventsOrderSql()}, f.bout_order DESC, f.id ASC`
    )
    .all() as FightInfo[];

  const prices = db
    .prepare(
      `SELECT fight_id, selection, odds_decimal, source, book, captured_at
       FROM (
         SELECT o.*, ROW_NUMBER() OVER (
                  PARTITION BY o.fight_id, o.selection
                  ORDER BY o.captured_at DESC, o.id DESC
                ) AS rn
         FROM odds_snapshots o
         JOIN fights f ON f.id = o.fight_id
         JOIN events e ON e.id = f.event_id
         WHERE ${UNSETTLED_CURRENT}
       )
       WHERE rn = 1`
    )
    .all() as PriceRow[];

  // Same model probability as the fight page: the AI row that picked the side.
  const ai = db
    .prepare(
      `SELECT p.fight_id, p.picked_fighter_id, p.confidence
       FROM predictions p
       JOIN fights f ON f.id = p.fight_id
       JOIN events e ON e.id = f.event_id
       WHERE p.source_type = 'ai' AND ${UNSETTLED_CURRENT}
       ORDER BY p.id ASC`
    )
    .all() as AiRow[];

  const bets = db
    .prepare(
      `SELECT rb.id, rb.fight_id, rb.bet_type, rb.pick, rb.confidence
       FROM recommended_bets rb
       JOIN fights f ON f.id = rb.fight_id
       JOIN events e ON e.id = f.event_id
       WHERE ${UNSETTLED_CURRENT}
       ORDER BY rb.id ASC`
    )
    .all() as BetRow[];

  const priceOf = new Map<string, PriceRow>();
  for (const p of prices) priceOf.set(`${p.fight_id}|${p.selection}`, p);
  const modelOf = new Map<string, number>();
  for (const row of ai) {
    const key = `${row.fight_id}|${row.picked_fighter_id}`;
    if (!modelOf.has(key)) modelOf.set(key, row.confidence);
  }
  const betsOf = new Map<number, BetRow[]>();
  for (const b of bets) {
    const list = betsOf.get(b.fight_id) ?? [];
    list.push(b);
    betsOf.set(b.fight_id, list);
  }

  const all: ValueSpot[] = [];
  const eventCounts: Record<string, number> = {};

  function add(
    fight: FightInfo,
    kind: ValueSpotKind,
    selection: string,
    label: string,
    betType: string,
    fighterId: number | null,
    modelProb: number | null,
    opposing: PriceRow | undefined
  ): boolean {
    const price = priceOf.get(`${fight.fight_id}|${selection}`);
    if (!price || modelProb == null || !Number.isFinite(modelProb)) return false;
    const quote = quoteOf(price);
    // Moneyline sides always name the other side (null when it is unpriced); bets have none.
    const opp = opposing ? quoteOf(opposing) : selection.startsWith("ml:") ? null : undefined;
    const a = assess(modelProb, quote, NO_SIZING, opp);
    if (!a || a.edge === null || a.ev === null) return false;
    all.push({
      kind,
      selection,
      label,
      betType,
      fighterId,
      fightId: fight.fight_id,
      eventId: fight.event_id,
      eventName: fight.event_name,
      eventDate: fight.event_date,
      fighterAName: fight.fighter_a_name,
      fighterBName: fight.fighter_b_name,
      modelProb,
      price: price.odds_decimal,
      opposingPrice: opp ? opp.odds : null,
      opposing: opp ?? null,
      fairProb: a.pMarket,
      devigged: a.devigged,
      edge: a.edge,
      ev: a.ev,
      evPer100: Math.round(a.ev * 10000) / 100,
      source: price.source,
      book: price.book,
      capturedAt: quote.capturedAt,
    });
    return true;
  }

  for (const f of fights) {
    eventCounts[String(f.event_id)] ??= 0;
    const sides: [number, string, number][] = [
      [f.fighter_a_id, f.fighter_a_name, f.fighter_b_id],
      [f.fighter_b_id, f.fighter_b_name, f.fighter_a_id],
    ];
    const mlSpots = new Set<number>();
    for (const [fighterId, name, otherId] of sides) {
      const added = add(
        f,
        "moneyline",
        `ml:${fighterId}`,
        name,
        "moneyline",
        fighterId,
        modelOf.get(`${f.fight_id}|${fighterId}`) ?? null,
        priceOf.get(`${f.fight_id}|ml:${otherId}`)
      );
      if (added) mlSpots.add(fighterId);
    }
    const fightSides = {
      fighterAId: f.fighter_a_id,
      fighterAName: f.fighter_a_name,
      fighterBId: f.fighter_b_id,
      fighterBName: f.fighter_b_name,
    };
    const seen = new Set<string>();
    for (const b of betsOf.get(f.fight_id) ?? []) {
      const selection = normalizeSelection(b.pick);
      if (selection === "bet:" || seen.has(selection)) continue;
      seen.add(selection);
      // "X to win" is X's moneyline: counted once, priced like the value panel.
      const pick = parsePick({ label: b.pick }, fightSides);
      if (pick?.kind === "moneyline") {
        if (mlSpots.has(pick.fighterId)) continue;
        const ml = `ml:${pick.fighterId}`;
        if (priceOf.has(`${f.fight_id}|${ml}`)) {
          const otherId = pick.fighterId === f.fighter_a_id ? f.fighter_b_id : f.fighter_a_id;
          add(f, "bet", ml, b.pick, b.bet_type, pick.fighterId, b.confidence, priceOf.get(`${f.fight_id}|ml:${otherId}`));
          continue;
        }
      }
      add(f, "bet", selection, b.pick, b.bet_type, null, b.confidence, undefined);
    }
  }

  for (const s of all) {
    if (isValueSpot(s.edge, s.ev)) eventCounts[String(s.eventId)] += 1;
  }

  const ranked = all
    .filter((s) => s.ev > 0)
    .sort(
      (x, y) =>
        y.ev - x.ev ||
        y.edge - x.edge ||
        x.fightId - y.fightId ||
        (x.selection < y.selection ? -1 : x.selection > y.selection ? 1 : 0)
    );

  const body: ValueResponse = { spots: ranked.slice(0, limit), total: ranked.length, eventCounts };
  return jsonOk(body);
}

export const GET = withErrorHandling("GET /api/value", getValue);
