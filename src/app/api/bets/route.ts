import { getDb } from "@/lib/db";
import {
  enumParam,
  intParam,
  jsonError,
  jsonOk,
  readJsonBody,
  requireSameOrigin,
  withErrorHandling,
} from "@/lib/api";
import { insertBet, listBets, loadBet, refreshOpenBets, validateNewBet } from "@/lib/betLedger";
import { BET_STATUSES } from "@/lib/bets";

/**
 * Bet ledger.
 *
 *   GET  /api/bets?status=&limit=&offset=   settle open bets from fight results, then list
 *                                           (newest first) with the ledger summary and the
 *                                           bankroll curve (BetsResponse in src/lib/bets.ts)
 *   POST /api/bets                          log a bet (JSON, same origin, 8 KB max); 201 with the bet
 *
 * PATCH and DELETE live in /api/bets/[id].
 */

const MAX_BODY_BYTES = 8 * 1024;

async function getBets(request: Request) {
  const status = enumParam(request, "status", BET_STATUSES);
  if (!status.ok) return status.response;
  const limit = intParam(request, "limit", { defaultValue: 50, min: 1, max: 200 });
  if (!limit.ok) return limit.response;
  const offset = intParam(request, "offset", { defaultValue: 0, min: 0, max: 1_000_000 });
  if (!offset.ok) return offset.response;

  return jsonOk(listBets(getDb(), { status: status.value, limit: limit.value, offset: offset.value }));
}

async function postBet(request: Request) {
  const refused = requireSameOrigin(request);
  if (refused) return refused;

  const contentType = request.headers.get("content-type") ?? "";
  if (!/^application\/json\b/i.test(contentType.trim())) {
    return jsonError(415, "Content-Type must be application/json");
  }

  const parsed = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  if (!parsed.ok) return parsed.response;

  const db = getDb();
  const checked = validateNewBet(db, parsed.value);
  if (!checked.ok) return jsonError(checked.status, checked.message);

  const id = insertBet(db, checked.value);
  // A bet logged on a fight that already has a result settles at once.
  refreshOpenBets(db, id);
  return jsonOk(loadBet(db, id), { status: 201 });
}

export const GET = withErrorHandling("GET /api/bets", getBets);
export const POST = withErrorHandling("POST /api/bets", postBet);
