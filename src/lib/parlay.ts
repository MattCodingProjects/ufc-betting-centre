/**
 * Pure parlay maths shared by the parlay API routes and the parlay page:
 * pick parsing, leg grading, contradiction and correlation checks, the
 * combined price and the stored slip format.
 *
 * Grading rules (per leg, once the fight has a final result):
 *
 * - No Contest voids every leg on that fight.
 * - Moneyline ("X to win", "X ML", market id `ml-<fighterId>`): WON when X
 *   won, LOST when the other fighter won, VOID on a Draw.
 * - Method ("X by KO/TKO", "X by Submission", "X by Decision"): WON only when
 *   X won by that method. A Draw or a win by another method (DQ included)
 *   is LOST.
 * - Rounds ("Over N.5 rounds", "Under N.5 rounds"): elapsed fight time is
 *   `(round - 1) * 300 + m:ss` seconds, compared with `N.5 * 300` seconds.
 *   Over wins when elapsed >= the line (a fight stopped exactly at 2:30 of
 *   round 3 has completed 2.5 rounds, so Over 2.5 wins), Under otherwise.
 * - Distance ("Fight goes the distance" / "does not go the distance"): the
 *   fight went the distance when the result is a Decision or a Draw that
 *   ended at 5:00 of round 3 or round 5, whatever the card position. It did
 *   not when the method or detail says technical (a technical decision or
 *   technical draw), or when the clock stopped anywhere else. The scheduled
 *   length is only a hint for an unmarked technical result: a title bout
 *   (`titleBout`, from the weight class) is five rounds for sure, so a
 *   decision at 5:00 of round 3 of one is MANUAL. A main event is only
 *   inferred to be five rounds from its bout order (a co-main promoted when
 *   the main event falls off is three), so its round 3 decision went the
 *   distance. A decision without round and clock is MANUAL.
 * - Combined picks ("X ML + Over 1.5 rounds"): every part must win; a lost
 *   part loses the pick. A void part (a Draw on the moneyline part) makes
 *   the pick MANUAL whatever the other parts did, because books settle a
 *   partly void combination differently (void, reduced, or lost).
 * - Anything else, or a final result missing the data a rule needs, is
 *   MANUAL: the user marks it WON, LOST or VOID.
 */

import { foldLetters } from "./fighters";
import { normalizeSelection, parseOddsInput, type OddsSource } from "./odds";

/* ---------- picks ---------- */

export type PickMethod = "KO/TKO" | "Submission" | "Decision";

export type ParsedPick =
  | { kind: "moneyline"; fighterId: number }
  | { kind: "method"; fighterId: number; method: PickMethod }
  | { kind: "rounds"; side: "over" | "under"; line: number }
  | { kind: "distance"; goes: boolean }
  | { kind: "all"; parts: ParsedPick[] };

/** The two corners of a fight, as the parser needs them. */
export interface FightSides {
  fighterAId: number;
  fighterAName: string;
  fighterBId: number;
  fighterBName: string;
  /**
   * Scheduled length in rounds (3, or 5 for title bouts and main events),
   * when known. See scheduledRoundsSql(). For a non-title bout this is
   * inferred from the bout order, so it is a hint, not a fact.
   */
  scheduledRounds?: number | null;
  /**
   * True for a title bout (the weight class says so), which is scheduled
   * for five rounds for sure. See titleBoutSql().
   */
  titleBout?: boolean | null;
}

/**
 * SQL expression for a fight's scheduled rounds, `fight` being the alias of
 * the fights table: 5 for a title bout (weight_class contains "Title") or
 * the main event (the highest bout_order of its event), else 3.
 */
export function scheduledRoundsSql(fight = "f"): string {
  return `(CASE
    WHEN ${fight}.weight_class LIKE '%title%' THEN 5
    WHEN ${fight}.bout_order > 0 AND ${fight}.bout_order =
      (SELECT MAX(sr.bout_order) FROM fights sr WHERE sr.event_id = ${fight}.event_id) THEN 5
    ELSE 3 END)`;
}

/**
 * SQL expression that is 1 for a title bout (weight_class contains "Title")
 * and 0 otherwise, `fight` being the alias of the fights table.
 */
export function titleBoutSql(fight = "f"): string {
  return `(CASE WHEN ${fight}.weight_class LIKE '%title%' THEN 1 ELSE 0 END)`;
}

/** What identifies a pick: the options market id and/or its label. */
export interface PickRef {
  marketId?: string | null;
  label: string;
}

/**
 * Lowercase, letters folded as in the fighter search (accents dropped, "ł"
 * to "l", "ß" to "ss": foldLetters in src/lib/fighters.ts), curly
 * apostrophes made straight, and anything other than letters, digits,
 * spaces and - / . + ' & turned into a space.
 */
function fold(text: string): string {
  return foldLetters(text)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^a-z0-9/\-.+'& ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Resolves a name as written in a pick ("Valen Ashcombe", "Ashcombe",
 * "Calloway-Reyes") to one corner of the fight. The text must be the full
 * name or a whole-word suffix of it (surname). Null when neither or both
 * corners match.
 */
export function resolveFighter(text: string, sides: FightSides): number | null {
  const t = fold(text);
  if (t === "") return null;
  const corners = [
    { id: sides.fighterAId, name: fold(sides.fighterAName) },
    { id: sides.fighterBId, name: fold(sides.fighterBName) },
  ];
  const exact = corners.filter((c) => c.name === t);
  if (exact.length === 1) return exact[0].id;
  const suffix = corners.filter((c) => c.name.endsWith(" " + t));
  if (suffix.length === 1) return suffix[0].id;
  return null;
}

const METHOD_WORDS: [RegExp, PickMethod][] = [
  [/^(ko\/tko|tko\/ko|ko|tko|knockout|ko or tko|tko or ko)$/, "KO/TKO"],
  [/^(submission|sub)$/, "Submission"],
  [/^((unanimous|split|majority) )?(decision|dec|points)$/, "Decision"],
];

function methodOf(text: string): PickMethod | null {
  for (const [re, m] of METHOD_WORDS) if (re.test(text)) return m;
  return null;
}

/** Parses one simple (non-combined) pick, already folded. */
function parseSimple(t: string, sides: FightSides): ParsedPick | null {
  let m = t.match(/^(?:fight )?(?:goes|will go|to go|go) (?:the distance|to (?:a )?decision)$/);
  if (m) return { kind: "distance", goes: true };
  m = t.match(
    /^(?:fight )?(?:does not|doesn't|doesnt|will not|won't|wont|to not|not) (?:go|reach|going) (?:the distance|to (?:a )?decision)$/
  );
  if (m) return { kind: "distance", goes: false };
  if (/^(?:fight )?(?:ends|finishes) inside the distance$/.test(t)) return { kind: "distance", goes: false };

  m = t.match(/^(over|under) (\d{1,2})\.5(?: rounds?)?$/);
  if (m) return { kind: "rounds", side: m[1] as "over" | "under", line: Number(m[2]) + 0.5 };

  m = t.match(/^(.+?) (?:wins )?by (.+)$/);
  if (m) {
    const method = methodOf(m[2]);
    const fighterId = method ? resolveFighter(m[1], sides) : null;
    return method && fighterId !== null ? { kind: "method", fighterId, method } : null;
  }

  m = t.match(/^(.+?) (?:to win|wins|ml|moneyline)$/);
  if (m) {
    const fighterId = resolveFighter(m[1], sides);
    return fighterId !== null ? { kind: "moneyline", fighterId } : null;
  }
  return null;
}

/**
 * Parses a pick into a structured bet. `ml-<fighterId>` market ids are
 * moneylines on that fighter; otherwise the label is parsed. Picks joined
 * with " + ", " & " or " and " become a combined pick. Returns null for
 * anything the grader cannot settle on its own.
 */
export function parsePick(ref: PickRef, sides: FightSides): ParsedPick | null {
  const ml = ref.marketId?.match(/^ml-(\d+)$/);
  if (ml) {
    const id = Number(ml[1]);
    return id === sides.fighterAId || id === sides.fighterBId ? { kind: "moneyline", fighterId: id } : null;
  }
  if (typeof ref.label !== "string") return null;
  const t = fold(ref.label).replace(/[.!]+$/, "").trim();
  if (t === "") return null;
  const pieces = t.split(/ \+ | & | and /);
  if (pieces.length > 1) {
    const parts = pieces.map((p) => parseSimple(p.trim(), sides));
    if (parts.some((p) => p === null)) return null;
    return { kind: "all", parts: parts as ParsedPick[] };
  }
  return parseSimple(t, sides);
}

/**
 * The opposite of a pick in the same market, as a label, or null when it
 * has no obvious inverse. Only single-condition picks are inverted (rounds
 * over/under, distance): the inverse of a combined pick such as
 * "X ML + Over 1.5 rounds" is not "X ML + Under 1.5 rounds", so combined
 * picks get null. Used by the options API to offer the other side of
 * Claude's rounds and distance recommendations.
 */
export function inversePick(pick: string): string | null {
  const lower = pick.toLowerCase();

  // "Fight does not go the distance" / "doesn't go the distance" -> "Fight goes the distance"
  if (/(does not|doesn'?t|won'?t|will not) (go|reach) the distance/i.test(pick)) {
    return "Fight goes the distance";
  }
  // "Fight goes the distance" / "Goes to decision" -> inverse
  if (/(goes? (to|the) (distance|decision)|fight goes the distance)/i.test(pick)) {
    return "Fight does NOT go the distance";
  }

  // "Over N.5 rounds" -> "Under N.5 rounds" and vice versa
  const overMatch = pick.match(/^over\s+([\d.]+)(\s+rounds?)?$/i);
  if (overMatch) {
    return `Under ${overMatch[1]}${overMatch[2] ?? ""}`;
  }
  const underMatch = pick.match(/^under\s+([\d.]+)(\s+rounds?)?$/i);
  if (underMatch) {
    return `Over ${underMatch[1]}${underMatch[2] ?? ""}`;
  }

  // Generic Yes/No
  if (/^yes$/i.test(lower.trim())) return "No";
  if (/^no$/i.test(lower.trim())) return "Yes";

  return null;
}

/** Selection key shared with odds_snapshots: `ml:<fighterId>` or `bet:<normalized label>`. */
export function selectionKey(ref: PickRef): string {
  const ml = ref.marketId?.match(/^ml-(\d+)$/);
  if (ml) return `ml:${ml[1]}`;
  return normalizeSelection(ref.label);
}

/* ---------- options API shapes ---------- */

/** Latest price of a market, from odds_snapshots. */
export interface ParlayPrice {
  /** Decimal odds. */
  decimal: number;
  source: OddsSource;
  book: string | null;
  /** ISO 8601 UTC. */
  capturedAt: string;
}

export interface ParlayMarket {
  /** `ml-<fighterId>`, `rec-<betId>` or `rec-<betId>-inv`. */
  id: string;
  category: string;
  label: string;
  /** Model probability: AI win probability, or Claude's confidence (1 minus it for an inverse). */
  confidence: number;
  source: string;
  /** Odds selection key: `ml:<fighterId>` or `bet:<normalized label>`. */
  selection: string;
  /** Fighter the pick backs, when it backs one to win (moneyline or method). */
  fighterId: number | null;
  /** Latest price for the selection, or null when none was recorded. */
  price: ParlayPrice | null;
}

/** One fight in GET /api/parlay/options. */
export interface ParlayFight extends FightSides {
  fightId: number;
  eventId: number;
  eventName: string;
  /** YYYY-MM-DD. */
  eventDate: string;
  weightClass: string;
  cardPosition: string;
  boutOrder: number;
  /** 5 for title bouts and main events, else 3. */
  scheduledRounds: number;
  /** True when the weight class names a title bout. */
  titleBout: boolean;
  markets: ParlayMarket[];
}

/* ---------- outcomes ---------- */

/** A fight result as GET /api/parlay/results returns it. */
export interface FightResult extends FightSides {
  fightId: number;
  winnerId: number | null;
  resultMethod: string | null;
  resultRound: number | null;
  resultTime: string | null;
  /** The method's detail as scraped ("Unanimous", "Technical Unanimous"), when known. */
  resultDetail?: string | null;
  status: "pending" | "final";
}

export type ResultKind = "win" | "draw" | "nc";

/** Classifies a result method: Draw and No Contest have no winner. */
export function resultKind(method: string | null | undefined): ResultKind {
  const m = (method ?? "").trim().toLowerCase();
  if (/^(no contest|nc|overturned)\b/.test(m)) return "nc";
  if (/^(draw|technical draw|split draw|majority draw|unanimous draw)\b/.test(m)) return "draw";
  return "win";
}

/** Maps a stored result method to a pick method, or null (DQ, unknown, missing). */
export function resultMethodKey(method: string | null | undefined): PickMethod | null {
  const m = (method ?? "").trim().toLowerCase();
  if (m === "") return null;
  if (/^(ko|tko|ko\/tko|tko\/ko|knockout)\b/.test(m)) return "KO/TKO";
  if (/^(sub|submission)\b/.test(m)) return "Submission";
  if (/\bdecision\b|^dec\b/.test(m)) return "Decision";
  return null;
}

export const ROUND_SECONDS = 300;

/** True when the method or its detail names a technical decision or draw. */
export function isTechnicalResult(method: string | null | undefined, detail?: string | null): boolean {
  return /\btechnical\b/i.test(method ?? "") || /\btechnical\b/i.test(detail ?? "");
}

/**
 * Whether a Decision or Draw went the distance (rules at the top of this
 * file): true at 5:00 of round 3 or 5, false when technical or stopped
 * anywhere else, null (MANUAL) without a clock or for a title bout scored
 * at 5:00 of round 3.
 */
function wentTheDistance(r: FightResult): boolean | null {
  const elapsed = elapsedSeconds(r.resultRound, r.resultTime);
  if (elapsed === null) return null;
  if (isTechnicalResult(r.resultMethod, r.resultDetail)) return false;
  if (elapsed % ROUND_SECONDS !== 0) return false;
  const round = elapsed / ROUND_SECONDS;
  if (round !== 3 && round !== 5) return false;
  if (round === 3 && r.titleBout === true) return null;
  return true;
}

/**
 * Elapsed fight time in seconds: `(round - 1) * 300 + m:ss`. Null unless
 * the round is 1 to 5 and the clock is m:ss within one five-minute round.
 */
export function elapsedSeconds(round: number | null | undefined, time: string | null | undefined): number | null {
  if (typeof round !== "number" || !Number.isInteger(round) || round < 1 || round > 5) return null;
  const m = typeof time === "string" ? time.trim().match(/^(\d):([0-5]\d)$/) : null;
  if (!m) return null;
  const clock = Number(m[1]) * 60 + Number(m[2]);
  if (clock > ROUND_SECONDS) return null;
  return (round - 1) * ROUND_SECONDS + clock;
}

/* ---------- grading ---------- */

export type LegGrade = "PENDING" | "WON" | "LOST" | "VOID" | "MANUAL";

/** Grades a parsed pick against a final result. */
function gradeParsed(pick: ParsedPick, r: FightResult): LegGrade {
  const kind = resultKind(r.resultMethod);
  if (kind === "nc") return "VOID";

  switch (pick.kind) {
    case "moneyline":
      if (kind === "draw") return "VOID";
      if (r.winnerId === null) return "MANUAL";
      return r.winnerId === pick.fighterId ? "WON" : "LOST";
    case "method": {
      if (kind === "draw") return "LOST";
      if (r.winnerId === null) return "MANUAL";
      if (r.winnerId !== pick.fighterId) return "LOST";
      if (!r.resultMethod) return "MANUAL";
      return resultMethodKey(r.resultMethod) === pick.method ? "WON" : "LOST";
    }
    case "rounds": {
      const elapsed = elapsedSeconds(r.resultRound, r.resultTime);
      if (elapsed === null) return "MANUAL";
      const over = elapsed >= pick.line * ROUND_SECONDS;
      return over === (pick.side === "over") ? "WON" : "LOST";
    }
    case "distance": {
      if (!r.resultMethod) return "MANUAL";
      const scored = kind === "draw" || resultMethodKey(r.resultMethod) === "Decision";
      if (!scored) return pick.goes ? "LOST" : "WON";
      const went = wentTheDistance(r);
      if (went === null) return "MANUAL";
      return went === pick.goes ? "WON" : "LOST";
    }
    case "all": {
      const grades = pick.parts.map((p) => gradeParsed(p, r));
      if (grades.includes("VOID")) return "MANUAL";
      if (grades.includes("LOST")) return "LOST";
      if (grades.includes("MANUAL")) return "MANUAL";
      return "WON";
    }
  }
}

/**
 * Grades one leg. PENDING until the result is final; then the rules at the
 * top of this file. A MANUAL leg takes the user's own mark when one is given.
 */
export function gradeLeg(
  ref: PickRef,
  result: FightResult | null | undefined,
  manual?: "won" | "lost" | null
): LegGrade {
  if (!result || result.status !== "final") return "PENDING";
  if (resultKind(result.resultMethod) === "nc") return "VOID";
  const pick = parsePick(ref, result);
  const grade = pick ? gradeParsed(pick, result) : "MANUAL";
  if (grade === "MANUAL" && manual) return manual === "won" ? "WON" : "LOST";
  return grade;
}

/* ---------- contradictions and correlation ---------- */

interface Outcome {
  winner: number;
  method: PickMethod;
  elapsed: number;
}

/**
 * Every distinguishable way a fight with a winner can end: either corner,
 * a finish in any half round of the scheduled rounds (lines are at N.5
 * rounds, so one midpoint per 150 s slot separates them all) or a decision
 * that goes the distance. A title bout runs five rounds with its decision
 * after five (one after three is MANUAL, so no leg can win on it); a bout
 * scheduled for three runs three. Otherwise, a main event (five rounds only
 * inferred from its bout order) or an unknown schedule, the fight is
 * modelled as up to five rounds with a decision after three or five, as the
 * grader accepts both.
 */
function outcomes(sides: FightSides): Outcome[] {
  const title = sides.titleBout === true;
  const three = !title && sides.scheduledRounds === 3;
  const rounds = three ? 3 : 5;
  const decisions = title ? [5] : three ? [3] : [3, 5];
  const list: Outcome[] = [];
  for (const winner of [sides.fighterAId, sides.fighterBId]) {
    for (let slot = 0; slot < rounds * 2; slot++) {
      const elapsed = slot * 150 + 75;
      list.push({ winner, method: "KO/TKO", elapsed }, { winner, method: "Submission", elapsed });
    }
    for (const r of decisions) list.push({ winner, method: "Decision", elapsed: r * ROUND_SECONDS });
  }
  return list;
}

function holds(pick: ParsedPick, o: Outcome): boolean {
  switch (pick.kind) {
    case "moneyline":
      return o.winner === pick.fighterId;
    case "method":
      return o.winner === pick.fighterId && o.method === pick.method;
    case "rounds":
      return (o.elapsed >= pick.line * ROUND_SECONDS) === (pick.side === "over");
    case "distance":
      return (o.method === "Decision") === pick.goes;
    case "all":
      return pick.parts.every((p) => holds(p, o));
  }
}

/** A leg as the conflict check needs it. */
export interface ConflictLeg extends PickRef {
  legId: string;
  fightId: number;
}

export type Conflict =
  | { kind: "duplicate"; with: string }
  | { kind: "contradiction"; with: string }
  | null;

/**
 * Checks a candidate leg against the slip. Blocks a leg that is already on
 * the slip (same selection, or a pick that wins in exactly the same
 * outcomes) and a leg that cannot win together with one already on it:
 * both moneyline sides, a pick and its inverse, or any two picks with no
 * common outcome (e.g. "A by KO/TKO" with "B to win"). `with` is the legId
 * it clashes with. `sides` lets labels be resolved to fighters; without it
 * only market ids and inverse labels are compared. With
 * `sides.scheduledRounds` the outcomes stop at the scheduled length, so
 * "Over 3.5 rounds" cannot go with "goes the distance" on a three round
 * bout; "Under 4.5 rounds" cannot go with it on a title bout, but can on a
 * main event, whose three round decision also goes the distance.
 */
export function findConflicts(
  slip: ConflictLeg[],
  candidate: ConflictLeg,
  sides?: FightSides | null
): Conflict {
  const candKey = selectionKey(candidate);
  const candPick = sides ? parsePick(candidate, sides) : null;
  const candOutcomes = sides && candPick ? outcomes(sides).map((o) => holds(candPick, o)) : null;

  for (const leg of slip) {
    if (leg.fightId !== candidate.fightId) continue;
    if (leg.legId === candidate.legId || selectionKey(leg) === candKey) {
      return { kind: "duplicate", with: leg.legId };
    }

    const legMl = leg.marketId?.match(/^ml-(\d+)$/);
    const candMl = candidate.marketId?.match(/^ml-(\d+)$/);
    if (legMl && candMl && legMl[1] !== candMl[1]) return { kind: "contradiction", with: leg.legId };

    const inv = inversePick(leg.label);
    const candInv = inversePick(candidate.label);
    if (
      (inv && normalizeSelection(inv) === candKey) ||
      (candInv && normalizeSelection(candInv) === selectionKey(leg))
    ) {
      return { kind: "contradiction", with: leg.legId };
    }

    if (sides && candOutcomes) {
      const legPick = parsePick(leg, sides);
      if (!legPick) continue;
      const legOutcomes = outcomes(sides).map((o) => holds(legPick, o));
      if (!legOutcomes.some((v, i) => v && candOutcomes[i])) return { kind: "contradiction", with: leg.legId };
      if (legOutcomes.every((v, i) => v === candOutcomes[i])) return { kind: "duplicate", with: leg.legId };
    }
  }
  return null;
}

/** Fight ids that carry more than one leg (their legs are correlated). */
export function correlatedFights(legs: { fightId: number }[]): Set<number> {
  const seen = new Set<number>();
  const dup = new Set<number>();
  for (const l of legs) {
    if (seen.has(l.fightId)) dup.add(l.fightId);
    seen.add(l.fightId);
  }
  return dup;
}

/* ---------- combining ---------- */

export interface CombineLeg {
  /** Decimal price, or null when none is set. */
  odds: number | null;
  /** Model probability (AI win probability or Claude confidence), or null. */
  modelProb: number | null;
  grade: LegGrade;
}

export type SlipStatus = "EMPTY" | "PENDING" | "LIVE" | "WON" | "LOST" | "VOID";

export interface Combined {
  /** Legs that count (not void). */
  activeLegs: number;
  voidLegs: number;
  /** Product of the active legs' prices; null when any active leg has no price. */
  decimal: number | null;
  /**
   * Product of the active legs' probabilities: the model probability where
   * there is one, else the leg price's implied probability. Null when a leg
   * has neither.
   */
  probability: number | null;
  /** Active legs priced by the model (the rest use the implied probability). */
  modelLegs: number;
  status: SlipStatus;
  wonLegs: number;
}

function validProb(p: number | null | undefined): p is number {
  return typeof p === "number" && Number.isFinite(p) && p > 0 && p < 1;
}

function validOdds(d: number | null | undefined): d is number {
  return typeof d === "number" && Number.isFinite(d) && d > 1;
}

/**
 * Combines legs into one parlay. Void legs drop out (price 1.00); MANUAL
 * legs count as still open. Status: LOST as soon as a leg loses, WON when
 * every active leg won, VOID when every leg is void, LIVE when some legs
 * are settled, else PENDING.
 */
export function combine(legs: CombineLeg[]): Combined {
  const active = legs.filter((l) => l.grade !== "VOID");
  let decimal: number | null = 1;
  let probability: number | null = 1;
  let modelLegs = 0;
  for (const l of active) {
    decimal = decimal !== null && validOdds(l.odds) ? decimal * l.odds : null;
    if (validProb(l.modelProb)) {
      modelLegs++;
      if (probability !== null) probability *= l.modelProb;
    } else if (probability !== null && validOdds(l.odds)) {
      probability *= 1 / l.odds;
    } else {
      probability = null;
    }
  }
  const wonLegs = active.filter((l) => l.grade === "WON").length;
  let status: SlipStatus;
  if (legs.length === 0) status = "EMPTY";
  else if (active.some((l) => l.grade === "LOST")) status = "LOST";
  else if (active.length === 0) status = "VOID";
  else if (wonLegs === active.length) status = "WON";
  else if (wonLegs > 0 || legs.length !== active.length) status = "LIVE";
  else status = "PENDING";

  return {
    activeLegs: active.length,
    voidLegs: legs.length - active.length,
    decimal: active.length === 0 ? null : decimal,
    probability: active.length === 0 ? null : probability,
    modelLegs,
    status,
    wonLegs,
  };
}

/**
 * What the LOG PARLAY dialog gets for the model side of a slip. A slip with
 * same-fight legs is correlated: the product of its leg probabilities is
 * wrong, so the dialog gets no model probability (no EV, edge or Kelly stake,
 * and none is stored on the bet) and says why. Otherwise the combined
 * probability, only when every active leg has a model probability.
 */
export function slipLogModel(
  combined: Pick<Combined, "probability" | "modelLegs" | "activeLegs">,
  correlatedCount: number
): { modelProbability: number | null; correlated: boolean } {
  if (correlatedCount > 0) return { modelProbability: null, correlated: true };
  return {
    modelProbability: combined.modelLegs === combined.activeLegs ? combined.probability : null,
    correlated: false,
  };
}

/* ---------- stored slip ---------- */

export const SLIP_STORAGE_KEY = "ufc-bc-parlay";

/**
 * One leg on the slip, as stored under `ufc-bc-parlay` (a JSON array). The
 * first eight fields are the original format; the rest were added later and
 * are optional so old slips keep loading.
 */
export interface SlipLeg {
  legId: string;
  fightId: number;
  matchup: string;
  eventName: string;
  marketId: string;
  category: string;
  label: string;
  /** Model probability shown when the leg was added. */
  confidence: number | null;
  /** `ml:<fighterId>` or `bet:<normalized label>`. */
  selection: string;
  /** Decimal price; undefined until one was looked up or typed, null when cleared. */
  odds?: number | null;
  /** The user's own grade for a MANUAL leg. */
  manual?: "won" | "lost" | null;
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

/**
 * Reads the stored slip. Accepts the current format and the original one
 * (legs without selection, odds or manual), and a `{ legs: [...] }`
 * wrapper. Invalid entries are dropped; duplicate legIds keep the first.
 */
export function parseStoredSlip(raw: string | null): SlipLeg[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (data && typeof data === "object" && !Array.isArray(data) && Array.isArray((data as { legs?: unknown }).legs)) {
    data = (data as { legs: unknown[] }).legs;
  }
  if (!Array.isArray(data)) return [];

  const out: SlipLeg[] = [];
  const ids = new Set<string>();
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const d = item as Record<string, unknown>;
    const legId = str(d.legId);
    const marketId = str(d.marketId);
    const label = str(d.label);
    const fightId = d.fightId;
    if (!legId || marketId === null || label === null || ids.has(legId)) continue;
    if (typeof fightId !== "number" || !Number.isSafeInteger(fightId) || fightId <= 0) continue;
    ids.add(legId);

    const conf = d.confidence;
    const leg: SlipLeg = {
      legId,
      fightId,
      matchup: str(d.matchup) ?? "",
      eventName: str(d.eventName) ?? "",
      marketId,
      category: str(d.category) ?? "",
      label,
      confidence: typeof conf === "number" && Number.isFinite(conf) && conf >= 0 && conf <= 1 ? conf : null,
      selection: selectionKey({ marketId, label }),
    };
    if (d.odds === null) leg.odds = null;
    else if (validOdds(d.odds as number) && (d.odds as number) <= 1001) leg.odds = d.odds as number;
    if (d.manual === "won" || d.manual === "lost") leg.manual = d.manual;
    out.push(leg);
  }
  return out;
}

/** Parses a typed price; null for blank or invalid text. */
export function parseLegPrice(text: string): number | null {
  return parseOddsInput(text)?.decimal ?? null;
}

/* ---------- market list ---------- */

/**
 * What a market backs, for spotting the same bet offered twice: the parsed
 * pick when the label parses (so the AI moneyline "X to win" and Claude's
 * recommended "X to win" or "X ML" are one market), else its selection key.
 */
function marketKey(m: Pick<ParlayMarket, "id" | "label" | "selection">, sides: FightSides): string {
  const pick = parsePick({ marketId: m.id, label: m.label }, sides);
  return pick ? `pick:${JSON.stringify(pick)}` : m.selection;
}

/** 2 for a price, plus 1 for a usable model probability. */
function marketScore(m: Pick<ParlayMarket, "price" | "confidence">): number {
  return (m.price ? 2 : 0) + (validProb(m.confidence) ? 1 : 0);
}

/**
 * Drops markets that back the same bet as one listed before them, keeping
 * one per selection: the one with a price and a model probability, and on a
 * tie the first (the AI moneyline comes before Claude's recommendation). The
 * kept market takes the place of the first of its group.
 */
export function dedupeMarkets<M extends Pick<ParlayMarket, "id" | "label" | "selection" | "price" | "confidence">>(
  markets: M[],
  sides: FightSides
): M[] {
  const out: M[] = [];
  const slot = new Map<string, number>();
  for (const m of markets) {
    const key = marketKey(m, sides);
    const i = slot.get(key);
    if (i === undefined) {
      slot.set(key, out.length);
      out.push(m);
    } else if (marketScore(m) > marketScore(out[i])) {
      out[i] = m;
    }
  }
  return out;
}

/* ---------- slip vs ledger ---------- */

/**
 * A leg as the ledger stores it: `<fightId>|<selection>`, the selection
 * normalized the way POST /api/bets does (`ml:<id>`, or `bet:` and the
 * lowercased pick).
 */
export function ledgerLegKey(fightId: number, selection: string): string {
  const ml = /^ml:(\d+)$/i.exec(selection.trim());
  const sel = ml ? `ml:${ml[1]}` : normalizeSelection(selection.trim().replace(/^bet:/i, ""));
  return `${fightId}|${sel}`;
}

/** A ledger bet as GET /api/bets returns it, as far as the slip comparison needs. */
export interface LedgerBetRef {
  id: number;
  status: string;
  legs: { fightId: number; selection: string }[];
}

/**
 * The first open ledger bet with exactly the slip's legs (same fights and
 * selections, any order), or null. `ignoreId` skips one bet, such as the
 * one just logged from this slip.
 */
export function findOpenDuplicate<B extends LedgerBetRef>(
  slip: { fightId: number; selection: string }[],
  bets: B[],
  ignoreId: number | null = null
): B | null {
  if (slip.length === 0) return null;
  const want = new Set(slip.map((l) => ledgerLegKey(l.fightId, l.selection)));
  if (want.size !== slip.length) return null;
  for (const b of bets) {
    if (b.status !== "open" || b.id === ignoreId || b.legs.length !== want.size) continue;
    const have = new Set(b.legs.map((l) => ledgerLegKey(l.fightId, l.selection)));
    if (have.size === want.size && [...have].every((k) => want.has(k))) return b;
  }
  return null;
}
