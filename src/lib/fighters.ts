/**
 * Pure helpers for fighter search, compare and the tale of the tape:
 * accent-insensitive name matching, weight classes derived from bout labels,
 * height and reach parsing, age and win percentage.
 */

import { parseEventDate } from "./dates";

// Letters that NFKD does not decompose into a base letter plus a mark.
const LETTER_FOLDS: Record<string, string> = {
  "ł": "l",
  "đ": "d",
  "ð": "d",
  "ø": "o",
  "ħ": "h",
  "ı": "i",
  "ŧ": "t",
  "þ": "th",
  "æ": "ae",
  "œ": "oe",
  "ß": "ss",
};
const LETTER_FOLD_RE = new RegExp(`[${Object.keys(LETTER_FOLDS).join("")}]`, "g");
// Combining marks left behind by NFKD (diacritics, extended and supplement blocks).
const COMBINING_MARKS_RE = /[̀-ͯ᪰-᫿᷀-᷿⃐-⃿︠-︯]/g;

/**
 * Lower-cased, accent-free letters: NFKD plus mark removal ("é" to "e") and
 * a few letters NFKD leaves alone ("ł" to "l"). Punctuation is kept.
 */
export function foldLetters(value: string): string {
  return value
    .normalize("NFKD")
    .replace(COMBINING_MARKS_RE, "")
    .toLowerCase()
    .replace(LETTER_FOLD_RE, (ch) => LETTER_FOLDS[ch] ?? ch);
}

/**
 * Lower-cased, accent-free form of a name for matching: foldLetters() and
 * every run of other characters (hyphens, apostrophes, dots) to one space.
 */
export function foldText(value: string): string {
  return foldLetters(value)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * True when every word of the query appears in one of the texts, or the
 * query without spaces appears in a text without spaces ("omalley" finds
 * "O'Malley"). An empty query matches everything.
 */
export function matchesQuery(query: string, texts: Array<string | null | undefined>): boolean {
  const q = foldText(query);
  if (!q) return true;
  const folded = texts.filter((t): t is string => !!t).map(foldText);
  const haystack = folded.join(" ");
  const tokens = q.split(" ");
  if (tokens.every((t) => haystack.includes(t))) return true;
  const compactQuery = q.replace(/ /g, "");
  return folded.some((t) => t.replace(/ /g, "").includes(compactQuery));
}

/** "Lightweight Title Bout" and "Lightweight Bout" both give "Lightweight". */
export function weightClassFromBout(label: string | null | undefined): string | null {
  if (!label) return null;
  const cleaned = label
    .replace(/\s+title\s+bout\s*$/i, "")
    .replace(/\s+bout\s*$/i, "")
    .trim();
  return cleaned || null;
}

const WEIGHT_CLASS_ORDER = [
  "flyweight",
  "bantamweight",
  "featherweight",
  "lightweight",
  "welterweight",
  "middleweight",
  "light heavyweight",
  "heavyweight",
  "women's strawweight",
  "women's flyweight",
  "women's bantamweight",
  "women's featherweight",
];

/** Orders weight classes lightest first, men then women, unknown names last (A to Z). */
export function compareWeightClasses(a: string, b: string): number {
  const ia = WEIGHT_CLASS_ORDER.indexOf(a.toLowerCase());
  const ib = WEIGHT_CLASS_ORDER.indexOf(b.toLowerCase());
  const ra = ia === -1 ? WEIGHT_CLASS_ORDER.length : ia;
  const rb = ib === -1 ? WEIGHT_CLASS_ORDER.length : ib;
  return ra !== rb ? ra - rb : a.localeCompare(b);
}

const NUMBER = String.raw`(\d+(?:\.\d+)?)`;
const FEET_INCHES_RE = new RegExp(
  String.raw`^${NUMBER}\s*(?:'|′|’|ft\.?|feet|foot)\s*(?:${NUMBER}\s*(?:"|''|″|”|in\.?|inch(?:es)?)?)?$`,
  "i"
);
const INCHES_RE = new RegExp(String.raw`^${NUMBER}\s*(?:"|''|″|”|in\.?|inch(?:es)?)?$`, "i");
const CM_RE = new RegExp(String.raw`^${NUMBER}\s*cm$`, "i");

/**
 * Length in inches from a height or reach string: 6'2", 6' 2", 6 ft 2 in,
 * 6', 74", 74 in, 70.5", 188 cm or a bare number (8 or less reads as feet,
 * more as inches). Null when empty or unparseable.
 */
export function parseLengthInches(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  const text = value.trim();
  if (!text) return null;

  const fi = FEET_INCHES_RE.exec(text);
  if (fi) {
    const feet = Number(fi[1]);
    const inches = fi[2] === undefined ? 0 : Number(fi[2]);
    if (inches >= 12) return null;
    return feet * 12 + inches;
  }
  const cm = CM_RE.exec(text);
  if (cm) return Math.round((Number(cm[1]) / 2.54) * 10) / 10;
  const inch = INCHES_RE.exec(text);
  if (inch) {
    const n = Number(inch[1]);
    if (n <= 0) return null;
    const bare = text.slice(inch[1].length).trim() === "";
    return bare && n <= 8 ? n * 12 : n;
  }
  return null;
}

/** Whole years since a "YYYY-MM-DD" date of birth, or null. */
export function ageFromDob(dob: string | null | undefined, now: Date = new Date()): number | null {
  const born = parseEventDate(dob);
  if (!born) return null;
  let age = now.getFullYear() - born.getFullYear();
  const beforeBirthday =
    now.getMonth() < born.getMonth() ||
    (now.getMonth() === born.getMonth() && now.getDate() < born.getDate());
  if (beforeBirthday) age -= 1;
  return age >= 0 ? age : null;
}

/** Wins over all decided and drawn bouts, 0 to 100 with one decimal, or null without bouts. */
export function winPct(wins: number, losses: number, draws = 0): number | null {
  const total = wins + losses + draws;
  if (!Number.isFinite(total) || total <= 0) return null;
  return Math.round((wins / total) * 1000) / 10;
}

/** Short method label for a result: KO/TKO, SUB, DEC, DQ, DRAW, NC. */
export function formatMethod(method: string | null | undefined): string | null {
  if (!method) return null;
  const m = method.trim().toLowerCase();
  if (m.startsWith("ko") || m.startsWith("tko")) return "KO/TKO";
  if (m.startsWith("sub")) return "SUB";
  if (m.startsWith("dec") || m.includes("decision")) return "DEC";
  if (m === "dq" || m.startsWith("disq")) return "DQ";
  if (m.startsWith("draw")) return "DRAW";
  if (m === "nc" || m.startsWith("no contest")) return "NC";
  return method.trim().toUpperCase();
}
