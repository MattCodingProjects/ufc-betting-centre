import { getDb } from "@/lib/db";
import { idParam, jsonError, jsonOk, readJsonBody, requireSameOrigin, withErrorHandling } from "@/lib/api";
import {
  applyPatch,
  betLegIds,
  deleteBet,
  loadBet,
  refreshOpenBets,
  validatePatch,
} from "@/lib/betLedger";

/**
 * One bet in the ledger.
 *
 *   PATCH  /api/bets/[id]   { status?, note?, legs?: [{ id, status }] } (JSON, same origin, 4 KB max)
 *                           settle by hand (won, lost, void), reopen (open: every leg goes
 *                           back to open and is graded again), edit the note
 *                           or mark legs; returns the bet
 *   DELETE /api/bets/[id]   remove the bet and its legs (same origin)
 */

const MAX_BODY_BYTES = 4 * 1024;

type Ctx = { params: Promise<{ id: string }> };

async function patchBet(request: Request, { params }: Ctx) {
  const refused = requireSameOrigin(request);
  if (refused) return refused;

  const idCheck = idParam((await params).id, "id");
  if (!idCheck.ok) return idCheck.response;
  const id = idCheck.value;

  const contentType = request.headers.get("content-type") ?? "";
  if (!/^application\/json\b/i.test(contentType.trim())) {
    return jsonError(415, "Content-Type must be application/json");
  }
  const parsed = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  if (!parsed.ok) return parsed.response;

  const db = getDb();
  const legIds = betLegIds(db, id);
  if (legIds === null) return jsonError(404, "Bet not found");

  const checked = validatePatch(parsed.value, legIds);
  if (!checked.ok) return jsonError(checked.status, checked.message);

  applyPatch(db, id, checked.value);
  refreshOpenBets(db, id);
  return jsonOk(loadBet(db, id));
}

async function removeBet(request: Request, { params }: Ctx) {
  const refused = requireSameOrigin(request);
  if (refused) return refused;

  const idCheck = idParam((await params).id, "id");
  if (!idCheck.ok) return idCheck.response;

  if (!deleteBet(getDb(), idCheck.value)) return jsonError(404, "Bet not found");
  return jsonOk({ deleted: idCheck.value });
}

export const PATCH = withErrorHandling("PATCH /api/bets/[id]", patchBet);
export const DELETE = withErrorHandling("DELETE /api/bets/[id]", removeBet);
