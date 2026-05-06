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
}

interface Props {
  fighterA: FighterStats;
  fighterB: FighterStats;
}

type Direction = "higher" | "lower" | "none";

function parseNumeric(value: string | number | null): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return value;
  // Handle strings like "6'2"" or "75"" — extract first number
  const match = String(value).match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function StatRow({
  label,
  valA,
  valB,
  suffix,
  direction = "higher",
}: {
  label: string;
  valA: string | number | null;
  valB: string | number | null;
  suffix?: string;
  direction?: Direction;
}) {
  const numA = parseNumeric(valA);
  const numB = parseNumeric(valB);
  const displayA = valA !== null ? `${valA}${suffix ?? ""}` : "—";
  const displayB = valB !== null ? `${valB}${suffix ?? ""}` : "—";

  let aWinner = false;
  let bWinner = false;
  if (direction !== "none" && numA !== null && numB !== null && numA !== numB) {
    if (direction === "higher") {
      aWinner = numA > numB;
      bWinner = numB > numA;
    } else {
      aWinner = numA < numB;
      bWinner = numB < numA;
    }
  }

  return (
    <div className="stat-row">
      <span className={`stat-a ${aWinner ? "winner" : ""}`}>{displayA}</span>
      <span className="stat-label">{label}</span>
      <span className={`stat-b ${bWinner ? "winner" : ""}`}>{displayB}</span>
    </div>
  );
}

export default function TaleOfTheTape({ fighterA, fighterB }: Props) {
  return (
    <div className="border border-ufc-border bg-ufc-dark px-6 py-4">
      <div className="stat-row !border-b-2 !border-ufc-border pb-2.5 mb-1.5">
        <span className="stat-a font-display text-lg tracking-wider">
          {fighterA.name.toUpperCase()}
        </span>
        <span className="stat-label">STAT</span>
        <span className="stat-b font-display text-lg tracking-wider">
          {fighterB.name.toUpperCase()}
        </span>
      </div>
      <StatRow
        label="HEIGHT"
        valA={fighterA.height}
        valB={fighterB.height}
        direction="higher"
      />
      <StatRow
        label="REACH"
        valA={fighterA.reach}
        valB={fighterB.reach}
        direction="higher"
      />
      <StatRow
        label="STANCE"
        valA={fighterA.stance}
        valB={fighterB.stance}
        direction="none"
      />
      <StatRow
        label="SIG STR / MIN"
        valA={fighterA.sig_strikes_per_min}
        valB={fighterB.sig_strikes_per_min}
        direction="higher"
      />
      <StatRow
        label="STRIKING ACC"
        valA={fighterA.striking_accuracy}
        valB={fighterB.striking_accuracy}
        suffix="%"
        direction="higher"
      />
      <StatRow
        label="STR ABSORBED"
        valA={fighterA.strikes_absorbed_per_min}
        valB={fighterB.strikes_absorbed_per_min}
        direction="lower"
      />
      <StatRow
        label="TD AVG / 15"
        valA={fighterA.takedown_avg}
        valB={fighterB.takedown_avg}
        direction="higher"
      />
      <StatRow
        label="TD ACCURACY"
        valA={fighterA.takedown_accuracy}
        valB={fighterB.takedown_accuracy}
        suffix="%"
        direction="higher"
      />
      <StatRow
        label="TD DEFENSE"
        valA={fighterA.takedown_defense}
        valB={fighterB.takedown_defense}
        suffix="%"
        direction="higher"
      />
      <StatRow
        label="SUB AVG / 15"
        valA={fighterA.submission_avg}
        valB={fighterB.submission_avg}
        direction="higher"
      />
    </div>
  );
}
