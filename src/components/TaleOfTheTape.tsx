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

function StatRow({ label, valA, valB, suffix }: { label: string; valA: string | number | null; valB: string | number | null; suffix?: string }) {
  const displayA = valA != null ? `${valA}${suffix || ""}` : "—";
  const displayB = valB != null ? `${valB}${suffix || ""}` : "—";

  return (
    <div className="grid grid-cols-3 text-sm py-1 border-b border-ufc-border/50">
      <span className="text-white text-right pr-4">{displayA}</span>
      <span className="text-gray-500 text-center text-xs">{label}</span>
      <span className="text-white text-left pl-4">{displayB}</span>
    </div>
  );
}

export default function TaleOfTheTape({ fighterA, fighterB }: Props) {
  return (
    <div className="card-section border-ufc-teal">
      <h3 className="label-text text-ufc-teal mb-3">Tale of the Tape</h3>
      <div className="grid grid-cols-3 text-xs text-gray-500 mb-2 pb-1 border-b border-ufc-border">
        <span className="text-right pr-4">{fighterA.name}</span>
        <span className="text-center">Stat</span>
        <span className="text-left pl-4">{fighterB.name}</span>
      </div>
      <StatRow label="Height" valA={fighterA.height} valB={fighterB.height} />
      <StatRow label="Reach" valA={fighterA.reach} valB={fighterB.reach} />
      <StatRow label="Stance" valA={fighterA.stance} valB={fighterB.stance} />
      <StatRow label="Sig. Str/Min" valA={fighterA.sig_strikes_per_min} valB={fighterB.sig_strikes_per_min} />
      <StatRow label="Str. Accuracy" valA={fighterA.striking_accuracy} valB={fighterB.striking_accuracy} suffix="%" />
      <StatRow label="Str. Absorbed" valA={fighterA.strikes_absorbed_per_min} valB={fighterB.strikes_absorbed_per_min} />
      <StatRow label="TD Avg" valA={fighterA.takedown_avg} valB={fighterB.takedown_avg} />
      <StatRow label="TD Accuracy" valA={fighterA.takedown_accuracy} valB={fighterB.takedown_accuracy} suffix="%" />
      <StatRow label="TD Defense" valA={fighterA.takedown_defense} valB={fighterB.takedown_defense} suffix="%" />
      <StatRow label="Sub Avg" valA={fighterA.submission_avg} valB={fighterB.submission_avg} />
    </div>
  );
}
