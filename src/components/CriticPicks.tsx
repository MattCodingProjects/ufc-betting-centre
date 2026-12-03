import { OutcomeChip, type PickOutcome } from "@/components/FightResult";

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
  /**
   * Once the fight has a result: the winner's id, or null for a draw or a
   * no contest. Absent (undefined) before a result, which renders the rows
   * as for an upcoming fight.
   */
  winnerId?: number | null;
}

/** RIGHT, WRONG or NO WINNER for one critic pick; null before a result. */
export function criticOutcome(pickedId: number, winnerId: number | null | undefined): PickOutcome | null {
  if (winnerId === undefined) return null;
  if (winnerId === null) return "no-winner";
  return pickedId === winnerId ? "hit" : "miss";
}

export default function CriticPicks({
  picks,
  fighterAId,
  fighterAName,
  fighterBName,
  aiPickedFighterId = null,
  winnerId,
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
        const outcome = criticOutcome(pick.picked_fighter_id, winnerId);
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
              {outcome && (
                <span className="block mt-1">
                  <span className="sr-only">, </span>
                  <OutcomeChip outcome={outcome} words={{ hit: "RIGHT", miss: "WRONG" }} testId="critic-outcome" />
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
