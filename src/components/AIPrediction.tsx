interface Props {
  reasoning: string | null;
  confidence: number | null;
  pickedFighterName: string | null;
  methodOfVictory?: string | null;
}

export default function AIPrediction({
  reasoning,
  confidence,
  pickedFighterName,
  methodOfVictory = null,
}: Props) {
  if (!reasoning) {
    return (
      <p className="font-mono text-xs text-ufc-gray-2">
        AI ANALYSIS NOT YET GENERATED. HIT REFRESH DATA ON THE EVENTS PAGE.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-[auto_1fr] gap-6 items-start">
      {pickedFighterName && (
        <div className="border-2 border-ufc-teal p-4 text-center min-w-[180px]">
          <div className="font-mono text-[10px] text-ufc-teal tracking-[2px]">
            PICK
          </div>
          <div className="font-display text-3xl text-white leading-none mt-1">
            {pickedFighterName.toUpperCase()}
          </div>
          {methodOfVictory && (
            <div className="font-mono text-[11px] text-ufc-gray-1 mt-1.5">
              {methodOfVictory.toUpperCase()}
            </div>
          )}
          {confidence !== null && (
            <div className="font-mono text-[11px] text-ufc-gray-2 mt-1.5">
              {Math.round(confidence * 100)}% CONFIDENCE
            </div>
          )}
        </div>
      )}
      <p className="font-body text-sm text-ufc-gray-1 leading-relaxed whitespace-pre-line">
        {reasoning}
      </p>
    </div>
  );
}
