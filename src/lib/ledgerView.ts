/**
 * Display rules for ledger legs (src/app/ledger/page.tsx), kept out of the
 * page so they can be tested.
 */
import type { BetLegView, BetView, LegStatus } from "./bets";

/** A leg's chip: its stored status, or "hand" for a leg left ungraded on a bet settled by hand. */
export type ChipStatus = LegStatus | "hand";

/**
 * What a leg's chip shows. Settling a bet by hand (WON, LOST or VOID) can
 * leave legs ungraded (LOST keeps them as they are), so an open or GRADE IT
 * leg of a settled bet reads SETTLED BY HAND: the bet's status decides it.
 */
export function legChipStatus(leg: Pick<BetLegView, "status">, bet: Pick<BetView, "status">): ChipStatus {
  if (bet.status !== "open" && (leg.status === "open" || leg.status === "manual")) return "hand";
  return leg.status;
}

/**
 * True when a leg's CLV means nothing because no stake rode on it: the leg
 * is void, or the whole bet is (the bet's own CLV then reads N/A too).
 */
export function legClvVoid(leg: Pick<BetLegView, "status">, bet: Pick<BetView, "status">): boolean {
  return leg.status === "void" || bet.status === "void";
}
