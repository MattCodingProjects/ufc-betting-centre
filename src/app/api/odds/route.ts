import { getDb } from "@/lib/db";
import { idParam, jsonError, jsonOk, readJsonBody, requireSameOrigin, withErrorHandling } from "@/lib/api";
import {
  MAX_DECIMAL,
  MIN_DECIMAL,
  normalizeSelection,
  parseOddsInput,
  type OddsLine,
  type OddsMarket,
  type OddsPoint,
  type OddsResponse,
  type OddsSource,
} from "@/lib/odds";

/**
 * Odds snapshots for one fight.
 *
 *   GET    /api/odds?fightId=1   line history per moneyline side and per bet selection
 *   POST   /api/odds             add a manual price (JSON, same origin, 2 KB max)
 *   DELETE /api/odds?id=123      remove a manual price (demo and scraped rows are kept)
 */

const MAX_BODY_BYTES = 2048;
const MARKETS: readonly OddsMarket[] = ["moneyline", "method", "rounds", "other"];
type Market = OddsMarket;
const MAX_LABEL = 120;
const MAX_SELECTION = 200;
const MAX_BOOK = 60;

interface FightIds {
  id: number;
  fighter_a_id: number;
  fighter_b_id: number;
}

interface SnapshotRow {
  id: number;
  fight_id: number;
  market: Market;
  selection: string;
  fighter_id: number | null;
  label: string;
  odds_decimal: number;
  source: OddsSource;
  book: string | null;
  captured_at: string;
}

/** SQLite datetime('now') text ("YYYY-MM-DD HH:MM:SS", UTC) to ISO 8601 with Z. */
function toIso(sqliteUtc: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?Z?$/.exec(sqliteUtc);
  return m ? `${m[1]}T${m[2]}${m[3] ?? ""}Z` : sqliteUtc;
}

function toPoint(row: SnapshotRow): OddsPoint {
  return {
    id: row.id,
    odds: row.odds_decimal,
    source: row.source,
    book: row.book,
    label: row.label,
    capturedAt: toIso(row.captured_at),
  };
}

function emptyLine(market: Market, label: string, fighterId: number | null): OddsLine {
  return { market, label, fighterId, open: null, current: null, history: [] };
}

function getFight(fightId: number): FightIds | undefined {
  return getDb()
    .prepare("SELECT id, fighter_a_id, fighter_b_id FROM fights WHERE id = ?")
    .get(fightId) as FightIds | undefined;
}

async function getOdds(request: Request) {
  const fightIdParam = idParam(new URL(request.url).searchParams.get("fightId"), "fightId");
  if (!fightIdParam.ok) return fightIdParam.response;
  const fightId = fightIdParam.value;

  const fight = getFight(fightId);
  if (!fight) return jsonError(404, "Fight not found");

  const db = getDb();
  const names = db
    .prepare("SELECT id, name FROM fighters WHERE id IN (?, ?)")
    .all(fight.fighter_a_id, fight.fighter_b_id) as { id: number; name: string }[];
  const nameOf = (id: number) => names.find((n) => n.id === id)?.name ?? `Fighter ${id}`;

  const moneyline: Record<string, OddsLine> = {
    [fight.fighter_a_id]: emptyLine("moneyline", nameOf(fight.fighter_a_id), fight.fighter_a_id),
    [fight.fighter_b_id]: emptyLine("moneyline", nameOf(fight.fighter_b_id), fight.fighter_b_id),
  };
  const bets: Record<string, OddsLine> = {};

  const rows = db
    .prepare(
      `SELECT * FROM odds_snapshots WHERE fight_id = ?
       ORDER BY selection, captured_at ASC, id ASC`
    )
    .all(fightId) as SnapshotRow[];

  for (const row of rows) {
    let line: OddsLine | undefined;
    if (row.selection.startsWith("ml:")) {
      const fid = Number(row.selection.slice(3));
      line = moneyline[fid];
      if (!line) continue; // a side that is no longer in this fight
    } else {
      line = bets[row.selection] ??= emptyLine(row.market, row.label, row.fighter_id);
    }
    const point = toPoint(row);
    line.history.push(point);
    line.open ??= point;
    line.current = point;
    line.label = row.label;
  }

  const response: OddsResponse = { fightId, moneyline, bets };
  return jsonOk(response);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function optionalString(
  body: Record<string, unknown>,
  key: string,
  max: number
): { ok: true; value: string | null } | { ok: false; message: string } {
  const v = body[key];
  if (v === undefined || v === null) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false, message: `${key} must be a string` };
  const trimmed = v.trim().replace(/\s+/g, " ");
  if (trimmed.length > max) return { ok: false, message: `${key} is too long (max ${max} characters)` };
  return { ok: true, value: trimmed === "" ? null : trimmed };
}

function parseOddsValue(v: unknown): number | null {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    const d = Math.round(v * 10000) / 10000;
    return d >= MIN_DECIMAL && d <= MAX_DECIMAL ? d : null;
  }
  if (typeof v === "string") return parseOddsInput(v)?.decimal ?? null;
  return null;
}

function positiveInt(v: unknown): number | null {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null;
}

async function postOdds(request: Request) {
  const refused = requireSameOrigin(request);
  if (refused) return refused;

  const contentType = request.headers.get("content-type") ?? "";
  if (!/^application\/json\b/i.test(contentType.trim())) {
    return jsonError(415, "Content-Type must be application/json");
  }

  const parsed = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  if (!parsed.ok) return parsed.response;
  const body = parsed.value;
  if (!isRecord(body)) return jsonError(400, "Body must be a JSON object");

  const fightId = positiveInt(body.fightId);
  if (fightId === null) return jsonError(400, "fightId must be a positive integer");

  const market = body.market;
  if (typeof market !== "string" || !(MARKETS as readonly string[]).includes(market)) {
    return jsonError(400, `market must be one of: ${MARKETS.join(", ")}`);
  }

  const odds = parseOddsValue(body.odds);
  if (odds === null) {
    return jsonError(400, `odds must be a decimal price from ${MIN_DECIMAL} to ${MAX_DECIMAL} or American odds such as +150`);
  }

  let fighterId: number | null = null;
  if (body.fighterId !== undefined && body.fighterId !== null) {
    fighterId = positiveInt(body.fighterId);
    if (fighterId === null) return jsonError(400, "fighterId must be a positive integer");
  }

  const selectionIn = optionalString(body, "selection", MAX_SELECTION);
  if (!selectionIn.ok) return jsonError(400, selectionIn.message);
  const labelIn = optionalString(body, "label", MAX_LABEL);
  if (!labelIn.ok) return jsonError(400, labelIn.message);
  const bookIn = optionalString(body, "book", MAX_BOOK);
  if (!bookIn.ok) return jsonError(400, bookIn.message);

  const fight = getFight(fightId);
  if (!fight) return jsonError(404, "Fight not found");

  if (fighterId !== null && fighterId !== fight.fighter_a_id && fighterId !== fight.fighter_b_id) {
    return jsonError(400, "fighterId is not in this fight");
  }

  // Work out the selection key.
  let selection: string;
  let defaultLabel: string | null = null;
  const rawSelection = selectionIn.value;
  if (rawSelection === null || /^ml:/i.test(rawSelection)) {
    if (market !== "moneyline") {
      return jsonError(400, "selection is required for markets other than moneyline");
    }
    if (rawSelection !== null) {
      const fromKey = /^ml:([1-9]\d*)$/i.exec(rawSelection);
      const keyId = fromKey ? Number(fromKey[1]) : null;
      if (keyId === null) return jsonError(400, "selection must be ml:<fighterId> or a bet description");
      if (fighterId !== null && keyId !== fighterId) {
        return jsonError(400, "selection does not match fighterId");
      }
      if (keyId !== fight.fighter_a_id && keyId !== fight.fighter_b_id) {
        return jsonError(400, "fighterId is not in this fight");
      }
      fighterId = keyId;
    }
    if (fighterId === null) return jsonError(400, "moneyline prices need fighterId or selection");
    selection = `ml:${fighterId}`;
    const fighter = getDb().prepare("SELECT name FROM fighters WHERE id = ?").get(fighterId) as
      | { name: string }
      | undefined;
    defaultLabel = fighter?.name ?? `Fighter ${fighterId}`;
  } else {
    const text = rawSelection.replace(/^bet:/i, "");
    selection = normalizeSelection(text);
    if (selection === "bet:") return jsonError(400, "selection is empty");
    defaultLabel = text.trim().replace(/[.!]+$/, "").trim();
  }

  const label = labelIn.value ?? defaultLabel;

  const info = getDb()
    .prepare(
      `INSERT INTO odds_snapshots (fight_id, market, selection, fighter_id, label, odds_decimal, source, book)
       VALUES (?, ?, ?, ?, ?, ?, 'manual', ?)`
    )
    .run(fightId, market, selection, fighterId, label, odds, bookIn.value);

  const row = getDb()
    .prepare("SELECT * FROM odds_snapshots WHERE id = ?")
    .get(Number(info.lastInsertRowid)) as SnapshotRow;

  return jsonOk(
    {
      ...toPoint(row),
      fightId: row.fight_id,
      market: row.market,
      selection: row.selection,
      fighterId: row.fighter_id,
    },
    { status: 201 }
  );
}

async function deleteOdds(request: Request) {
  const refused = requireSameOrigin(request);
  if (refused) return refused;

  const idCheck = idParam(new URL(request.url).searchParams.get("id"), "id");
  if (!idCheck.ok) return idCheck.response;

  const db = getDb();
  const row = db.prepare("SELECT id, source FROM odds_snapshots WHERE id = ?").get(idCheck.value) as
    | { id: number; source: string }
    | undefined;
  if (!row) return jsonError(404, "Odds snapshot not found");
  if (row.source !== "manual") return jsonError(403, "Only manually entered odds can be deleted");

  db.prepare("DELETE FROM odds_snapshots WHERE id = ? AND source = 'manual'").run(row.id);
  return jsonOk({ deleted: row.id });
}

export const GET = withErrorHandling("GET /api/odds", getOdds);
export const POST = withErrorHandling("POST /api/odds", postOdds);
export const DELETE = withErrorHandling("DELETE /api/odds", deleteOdds);
