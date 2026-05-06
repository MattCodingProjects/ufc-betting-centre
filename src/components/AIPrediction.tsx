interface Props {
  reasoning: string | null;
  confidence: number | null;
  pickedFighterName: string | null;
}

export default function AIPrediction({ reasoning, confidence, pickedFighterName }: Props) {
  return (
    <div className="card-section border-ufc-gold">
      <h3 className="label-text text-ufc-gold mb-3">AI Prediction</h3>
      {reasoning ? (
        <>
          {pickedFighterName && confidence && (
            <p className="text-white font-bold mb-2">
              Pick: {pickedFighterName} ({Math.round(confidence * 100)}% confidence)
            </p>
          )}
          <p className="text-gray-400 text-sm whitespace-pre-line">{reasoning}</p>
        </>
      ) : (
        <p className="text-gray-600 text-sm">AI analysis not yet generated. Hit &quot;Refresh Data&quot; on the events page.</p>
      )}
    </div>
  );
}
