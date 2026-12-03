import { OutcomeChip, type PickOutcome } from "@/components/FightResult";

interface Props {
  reasoning: string | null;
  /** Win probability of the picked fighter (0 to 1). */
  confidence: number | null;
  pickedFighterName: string | null;
  methodOfVictory?: string | null;
  /** How the pick fared once the fight has a result; null or absent before. */
  outcome?: PickOutcome | null;
}

/** "80% WIN PROBABILITY": the figure is the chance the pick wins, not the method. */
export function winProbabilityLabel(confidence: number): string {
  return `${Math.round(confidence * 100)}% WIN PROBABILITY`;
}

export default function AIPrediction({
  reasoning,
  confidence,
  pickedFighterName,
  methodOfVictory = null,
  outcome = null,
}: Props) {
  if (!reasoning) {
    return (
      <p className="font-mono text-label-md text-ufc-gray-2">
        AI ANALYSIS NOT YET GENERATED. HIT REFRESH DATA ON THE EVENTS PAGE.
      </p>
    );
  }

  const border =
    outcome === "miss" ? "border-ufc-red" : outcome === "no-winner" ? "border-ufc-border" : "border-ufc-teal";

  return (
    <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-6 items-start">
      {pickedFighterName && (
        <div className={`border-2 ${border} p-4 text-center min-w-[180px]`} data-testid="ai-pick-card">
          <div className="font-mono text-label-sm text-ufc-teal">
            PICK
            {outcome && (
              <>
                {" "}
                <OutcomeChip outcome={outcome} words={{ hit: "HIT", miss: "MISS" }} testId="ai-pick-outcome" />
              </>
            )}
          </div>
          <div className="font-display text-3xl text-white leading-none mt-1">
            {pickedFighterName.toUpperCase()}
          </div>
          {confidence !== null && (
            <div className="font-mono text-label-md text-ufc-gray-1 mt-2">
              {winProbabilityLabel(confidence)}
            </div>
          )}
          {methodOfVictory && (
            <div className="font-mono text-label-md text-ufc-gray-2 mt-2">
              METHOD: {methodOfVictory.toUpperCase()}
            </div>
          )}
        </div>
      )}
      <p className="font-body text-body text-ufc-gray-1 whitespace-pre-line">
        {reasoning}
      </p>
    </div>
  );
}
