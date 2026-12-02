interface CriticPick {
  source_name: string;
  picked_fighter_id: number;
  confidence: number;
  reasoning: string | null;
}

interface Props {
  picks: CriticPick[];
  fighterAId: number;
  fighterAName: string;
  fighterBName: string;
  aiPickedFighterId?: number | null;
}

export default function CriticPicks({
  picks,
  fighterAId,
  fighterAName,
  fighterBName,
  aiPickedFighterId = null,
}: Props) {
  if (picks.length === 0) {
    return (
      <p className="font-mono text-label-sm text-ufc-gray-2">
        NO CRITIC PICKS AVAILABLE YET.
      </p>
    );
  }

  return (
    <div className="border border-ufc-border bg-ufc-dark">
      {picks.map((pick, i) => {
        const pickedAName = pick.picked_fighter_id === fighterAId;
        const matchesAI =
          aiPickedFighterId !== null &&
          pick.picked_fighter_id === aiPickedFighterId;
        const pickColor = matchesAI ? "text-ufc-teal" : "text-ufc-red";
        return (
          <div
            key={`${pick.source_name}-${i}`}
            className="grid grid-cols-1 gap-y-1 sm:grid-cols-[140px_minmax(0,1fr)_100px] sm:gap-y-0 items-center px-4 py-3 border-b border-ufc-border-soft last:border-b-0 transition-colors duration-tap"
          >
            <div className="min-w-0 break-words font-display text-body text-white">
              {pick.source_name.toUpperCase()}
            </div>
            <div className="min-w-0 break-words font-body italic text-body text-ufc-gray-1">
              {pick.reasoning ? `"${pick.reasoning}"` : ""}
            </div>
            <div
              className={`min-w-0 break-words font-mono text-label-sm sm:text-right ${pickColor} font-bold`}
            >
              {(pickedAName ? fighterAName : fighterBName).toUpperCase()}
              {aiPickedFighterId !== null && (
                <span className="block font-normal text-ufc-gray-2">
                  <span className="sr-only">, </span>
                  {matchesAI ? "WITH AI" : "VS AI"}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
