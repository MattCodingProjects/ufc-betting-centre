import { formatOdds, formatPct, type OddsFormat } from "./odds";
import type { Combined } from "./parlay";

/**
 * Screen reader text for the parlay slip's live status region: what just
 * happened, the parlay's result when it has one, then the slip as it now
 * stands, e.g. "Leg added. 3 legs, combined odds +8227, implied 1.2%."
 */

/** Spoken parlay result, or null while nothing is settled. */
export function slipStatusPhrase(c: Pick<Combined, "status" | "wonLegs" | "activeLegs">): string | null {
  switch (c.status) {
    case "WON":
      return "Parlay hit.";
    case "LOST":
      return "Parlay busted.";
    case "VOID":
      return "All legs void, stake returned.";
    case "LIVE":
      return `Live: ${c.wonLegs} of ${c.activeLegs} legs hit.`;
    default:
      return null;
  }
}

/** The slip in one sentence: leg count, combined price and its implied probability. */
export function slipSummary(
  legs: number,
  decimal: number | null,
  format: OddsFormat,
  correlated = false
): string {
  if (legs === 0) return "No legs on the slip.";
  const count = `${legs} leg${legs === 1 ? "" : "s"}`;
  let text: string;
  if (decimal !== null && Number.isFinite(decimal) && decimal > 1) {
    const implied = 1 / decimal;
    text = `${count}, combined odds ${formatOdds(decimal, format)}, implied ${formatPct(implied, implied < 0.01 ? 2 : 1)}.`;
  } else {
    text = `${count}, no combined price: add a price to every leg.`;
  }
  if (correlated) text += " Same-fight legs are correlated, so Kelly is off.";
  return text;
}

/** Joins an action ("Leg added."), the result phrase and the summary. */
export function slipAnnouncement(parts: (string | null | undefined)[]): string {
  return parts.filter((p): p is string => !!p).join(" ");
}
