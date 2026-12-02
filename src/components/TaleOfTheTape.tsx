import { ageFromDob, parseLengthInches, winPct } from "@/lib/fighters";

interface FighterStats {
  name: string;
  height: string | null;
  reach: string | null;
  stance: string | null;
  sig_strikes_per_min: number | null;
  striking_accuracy: number | null;
  strikes_absorbed_per_min: number | null;
  takedown_avg: number | null;
  takedown_accuracy: number | null;
  takedown_defense: number | null;
  submission_avg: number | null;
  /** Optional: adds AGE when either fighter has one. */
  dob?: string | null;
  /** Optional: add RECORD and WIN % when either fighter has them. */
  record_wins?: number | null;
  record_losses?: number | null;
  record_draws?: number | null;
}

interface Props {
  fighterA: FighterStats;
  fighterB: FighterStats;
}

type Direction = "higher" | "lower" | "none";

interface Row {
  label: string;
  displayA: string;
  displayB: string;
  numA: number | null;
  numB: number | null;
  direction: Direction;
}

const MISSING = "-";

function numeric(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function show(value: string | number | null | undefined, suffix = ""): string {
  if (value === null || value === undefined || value === "") return MISSING;
  return `${value}${suffix}`;
}

/** Reach as inches ("70.5\""), or the stored text when it does not parse. */
function showReach(value: string | null): string {
  const inches = parseLengthInches(value);
  return inches === null ? show(value) : `${inches}"`;
}

function recordOf(f: FighterStats): { text: string; pct: number | null } | null {
  if (typeof f.record_wins !== "number" || typeof f.record_losses !== "number") return null;
  const draws = typeof f.record_draws === "number" ? f.record_draws : 0;
  return {
    text: `${f.record_wins}-${f.record_losses}-${draws}`,
    pct: winPct(f.record_wins, f.record_losses, draws),
  };
}

function winnerOf(row: Row): "a" | "b" | null {
  const { numA, numB, direction } = row;
  if (direction === "none" || numA === null || numB === null || numA === numB) return null;
  const aBetter = direction === "higher" ? numA > numB : numA < numB;
  return aBetter ? "a" : "b";
}

function buildRows(a: FighterStats, b: FighterStats): Row[] {
  const stat = (
    label: string,
    valA: number | null,
    valB: number | null,
    direction: Direction,
    suffix = ""
  ): Row => ({
    label,
    displayA: show(valA, suffix),
    displayB: show(valB, suffix),
    numA: numeric(valA),
    numB: numeric(valB),
    direction,
  });

  const rows: Row[] = [
    {
      label: "HEIGHT",
      displayA: show(a.height),
      displayB: show(b.height),
      numA: parseLengthInches(a.height),
      numB: parseLengthInches(b.height),
      direction: "higher",
    },
    {
      label: "REACH",
      displayA: showReach(a.reach),
      displayB: showReach(b.reach),
      numA: parseLengthInches(a.reach),
      numB: parseLengthInches(b.reach),
      direction: "higher",
    },
    {
      label: "STANCE",
      displayA: show(a.stance),
      displayB: show(b.stance),
      numA: null,
      numB: null,
      direction: "none",
    },
  ];

  const ageA = ageFromDob(a.dob);
  const ageB = ageFromDob(b.dob);
  if (ageA !== null || ageB !== null) rows.push(stat("AGE", ageA, ageB, "lower"));

  const recA = recordOf(a);
  const recB = recordOf(b);
  if (recA || recB) {
    rows.push({
      label: "RECORD",
      displayA: recA?.text ?? MISSING,
      displayB: recB?.text ?? MISSING,
      numA: null,
      numB: null,
      direction: "none",
    });
    rows.push(stat("WIN %", recA?.pct ?? null, recB?.pct ?? null, "higher", "%"));
  }

  rows.push(
    stat("SIG STR / MIN", a.sig_strikes_per_min, b.sig_strikes_per_min, "higher"),
    stat("STRIKING ACC", a.striking_accuracy, b.striking_accuracy, "higher", "%"),
    stat("STR ABSORBED", a.strikes_absorbed_per_min, b.strikes_absorbed_per_min, "lower"),
    stat("TD AVG / 15", a.takedown_avg, b.takedown_avg, "higher"),
    stat("TD ACCURACY", a.takedown_accuracy, b.takedown_accuracy, "higher", "%"),
    stat("TD DEFENSE", a.takedown_defense, b.takedown_defense, "higher", "%"),
    stat("SUB AVG / 15", a.submission_avg, b.submission_avg, "higher")
  );
  return rows;
}

/**
 * Advantages per fighter over the rows both fighters can be compared on
 * (a directed stat with a value on each side). Ties count for neither.
 */
export function tapeAdvantages(a: FighterStats, b: FighterStats) {
  let compared = 0;
  let aCount = 0;
  let bCount = 0;
  for (const row of buildRows(a, b)) {
    if (row.direction === "none" || row.numA === null || row.numB === null) continue;
    compared += 1;
    const w = winnerOf(row);
    if (w === "a") aCount += 1;
    if (w === "b") bCount += 1;
  }
  return { a: aCount, b: bCount, compared };
}

function StatRow({ row }: { row: Row }) {
  const winner = winnerOf(row);
  return (
    <div className="stat-row gap-x-2">
      <span className={`stat-a ${winner === "a" ? "winner" : ""}`}>
        {row.displayA}
        {winner === "a" && <span className="sr-only"> (advantage)</span>}
      </span>
      <span className="stat-label">{row.label}</span>
      <span className={`stat-b ${winner === "b" ? "winner" : ""}`}>
        {row.displayB}
        {winner === "b" && <span className="sr-only"> (advantage)</span>}
      </span>
    </div>
  );
}

export default function TaleOfTheTape({ fighterA, fighterB }: Props) {
  const rows = buildRows(fighterA, fighterB);
  const adv = tapeAdvantages(fighterA, fighterB);
  const leader = adv.a === adv.b ? null : adv.a > adv.b ? "a" : "b";

  return (
    <div className="border border-ufc-border bg-ufc-dark px-4 sm:px-6 py-4">
      <div className="stat-row gap-x-2 !border-b-2 !border-ufc-border pb-3 mb-2">
        <span className="stat-a font-display text-display-sm break-words min-w-0">
          {fighterA.name.toUpperCase()}
        </span>
        <span className="stat-label">STAT</span>
        <span className="stat-b font-display text-display-sm break-words min-w-0">
          {fighterB.name.toUpperCase()}
        </span>
      </div>
      {rows.map((row) => (
        <StatRow key={row.label} row={row} />
      ))}
      {adv.compared > 0 && (
        <div className="grid grid-cols-2 gap-3 pt-3 font-mono text-label-sm tabular-nums">
          <div className={`text-right ${leader === "a" ? "text-ufc-teal font-bold" : "text-ufc-gray-1"}`}>
            ADVANTAGES {adv.a}/{adv.compared}
            <span className="sr-only"> for {fighterA.name}</span>
          </div>
          <div className={`text-left ${leader === "b" ? "text-ufc-teal font-bold" : "text-ufc-gray-1"}`}>
            ADVANTAGES {adv.b}/{adv.compared}
            <span className="sr-only"> for {fighterB.name}</span>
          </div>
        </div>
      )}
    </div>
  );
}
