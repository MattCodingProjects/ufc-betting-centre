/**
 * The parlay slip outside the parlay page: ADD TO PARLAY on the fight page's
 * value cards and recommended bets, the TOP VALUE board and /value.
 *
 * The slip lives in localStorage under SLIP_STORAGE_KEY (`ufc-bc-parlay`),
 * read with parseStoredSlip() from src/lib/parlay.ts. A leg is built from
 * GET /api/parlay/options exactly as the parlay page builds one (legId
 * `<fightId>-<marketId>`, matchup, event name, market id, category, label,
 * model probability, selection and the market's latest price), so a leg
 * added here is the same leg the parlay page would add, and the page's
 * duplicate and contradiction checks (findConflicts) refuse the same legs.
 *
 * After a write, SLIP_CHANGE_EVENT is dispatched on window so an open parlay
 * page can reload the slip; other tabs get the browser's `storage` event.
 */

import {
  SLIP_STORAGE_KEY,
  findConflicts,
  parsePick,
  parseStoredSlip,
  selectionKey,
  type ParlayFight,
  type ParlayMarket,
  type PickRef,
  type SlipLeg,
} from "@/lib/parlay";

/** Window event dispatched after this module writes the slip. */
export const SLIP_CHANGE_EVENT = "ufc-bc-parlay-change";

/** What to add: a fight and a pick, by options market id (`ml-<fighterId>`, `rec-<betId>`) and/or label. */
export interface SlipMarketRef extends PickRef {
  fightId: number;
}

export type AddOutcome =
  | { ok: true; leg: SlipLeg; legNumber: number; message: string }
  | { ok: false; reason: "duplicate" | "contradiction" | "unavailable" | "error"; message: string };

function storageOf(storage?: Storage | null): Storage | null {
  if (storage) return storage;
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** The stored slip, or an empty one when storage is unavailable. */
export function readSlip(storage?: Storage | null): SlipLeg[] {
  const s = storageOf(storage);
  if (!s) return [];
  try {
    return parseStoredSlip(s.getItem(SLIP_STORAGE_KEY));
  } catch {
    return [];
  }
}

/** Stores the slip and dispatches SLIP_CHANGE_EVENT. False when storage refused the write. */
export function writeSlip(legs: SlipLeg[], storage?: Storage | null): boolean {
  const s = storageOf(storage);
  if (!s) return false;
  try {
    s.setItem(SLIP_STORAGE_KEY, JSON.stringify(legs));
  } catch {
    return false;
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(SLIP_CHANGE_EVENT, { detail: { legs: legs.length } }));
  }
  return true;
}

function samePick(a: PickRef, b: PickRef, sides: ParlayFight): boolean {
  const pa = parsePick(a, sides);
  const pb = parsePick(b, sides);
  return pa !== null && pb !== null && JSON.stringify(pa) === JSON.stringify(pb);
}

/**
 * The options market for a pick: the same market id, else the same
 * selection key, else a market whose pick parses the same (the options list
 * keeps one market per bet, so Claude's "X to win" is offered as the AI's
 * `ml-<X>` market when that one has a price and a model probability).
 */
export function findMarket(fight: ParlayFight, ref: PickRef): ParlayMarket | null {
  if (ref.marketId) {
    const byId = fight.markets.find((m) => m.id === ref.marketId);
    if (byId) return byId;
  }
  const key = selectionKey(ref);
  const byKey = fight.markets.find((m) => m.selection === key);
  if (byKey) return byKey;
  return fight.markets.find((m) => samePick({ marketId: m.id, label: m.label }, ref, fight)) ?? null;
}

/** The slip leg for an options market, field for field as the parlay page's ADD builds it. */
export function legFromMarket(fight: ParlayFight, market: ParlayMarket): SlipLeg {
  return {
    legId: `${fight.fightId}-${market.id}`,
    fightId: fight.fightId,
    matchup: `${fight.fighterAName} vs ${fight.fighterBName}`,
    eventName: fight.eventName,
    marketId: market.id,
    category: market.category,
    label: market.label,
    confidence: market.confidence,
    selection: market.selection,
    odds: market.price?.decimal ?? null,
  };
}

function legName(slip: SlipLeg[], legId: string): string {
  const n = slip.findIndex((l) => l.legId === legId);
  if (n < 0) return "A LEG ON THE SLIP";
  return `LEG ${String(n + 1).padStart(2, "0")} (${slip[n].label.toUpperCase()})`;
}

/**
 * Adds a market's leg to a slip, refusing what the parlay page refuses.
 * Pure: returns the outcome and the new slip (unchanged when refused).
 */
export function addLeg(
  slip: SlipLeg[],
  fight: ParlayFight,
  market: ParlayMarket
): { outcome: AddOutcome; slip: SlipLeg[] } {
  const leg = legFromMarket(fight, market);
  const conflict = findConflicts(slip, leg, fight);
  if (conflict) {
    const what = legName(slip, conflict.with);
    return {
      outcome:
        conflict.kind === "duplicate"
          ? { ok: false, reason: "duplicate", message: `ALREADY ON THE PARLAY SLIP AS ${what}.` }
          : {
              ok: false,
              reason: "contradiction",
              message: `BLOCKED: ${market.label.toUpperCase()} CANNOT WIN TOGETHER WITH ${what}.`,
            },
      slip,
    };
  }
  const next = [...slip, leg];
  const legNumber = next.length;
  return {
    outcome: {
      ok: true,
      leg,
      legNumber,
      message: `ADDED TO THE PARLAY SLIP AS LEG ${String(legNumber).padStart(2, "0")}.`,
    },
    slip: next,
  };
}

/** Fetches the parlay options (current fights and their markets). */
export async function fetchParlayOptions(fetchImpl: typeof fetch = fetch): Promise<ParlayFight[]> {
  const res = await fetchImpl("/api/parlay/options", { cache: "no-store" });
  if (!res.ok) throw new Error(`options ${res.status}`);
  return (await res.json()) as ParlayFight[];
}

/**
 * ADD TO PARLAY: looks the pick up in the parlay options and adds its leg to
 * the stored slip. Resolves to the outcome, with a message for the UI.
 */
export async function addToParlay(
  ref: SlipMarketRef,
  { fetchImpl = fetch, storage }: { fetchImpl?: typeof fetch; storage?: Storage | null } = {}
): Promise<AddOutcome> {
  let options: ParlayFight[];
  try {
    options = await fetchParlayOptions(fetchImpl);
  } catch {
    return { ok: false, reason: "error", message: "COULD NOT LOAD THE PARLAY MARKETS. TRY AGAIN." };
  }
  const fight = options.find((f) => f.fightId === ref.fightId);
  const market = fight ? findMarket(fight, ref) : null;
  if (!fight || !market) {
    return { ok: false, reason: "unavailable", message: "NOT OFFERED AS A PARLAY LEG (THE FIGHT MAY BE SETTLED)." };
  }
  const { outcome, slip } = addLeg(readSlip(storage), fight, market);
  if (!outcome.ok) return outcome;
  if (!writeSlip(slip, storage)) {
    return { ok: false, reason: "error", message: "COULD NOT SAVE THE SLIP: BROWSER STORAGE IS UNAVAILABLE." };
  }
  return outcome;
}
