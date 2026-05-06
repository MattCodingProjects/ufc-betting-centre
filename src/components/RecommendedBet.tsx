interface Bet {
  id: number;
  bet_type: string;
  pick: string;
  reasoning: string;
  confidence: number;
}

interface Props {
  bets: Bet[];
}

const BET_TYPE_LABELS: Record<string, string> = {
  moneyline: "Moneyline",
  method: "Method of Victory",
  rounds: "Over/Under Rounds",
  parlay: "Parlay Suggestion",
};

export default function RecommendedBet({ bets }: Props) {
  return (
    <div className="card-section border-ufc-teal">
      <h3 className="label-text text-ufc-teal mb-3">Recommended Bets</h3>
      {bets.length > 0 ? (
        <div className="space-y-3">
          {bets.map((bet) => (
            <div key={bet.id} className="bg-ufc-black rounded p-3">
              <div className="flex justify-between items-center mb-1">
                <span className="text-white font-bold text-sm">
                  {BET_TYPE_LABELS[bet.bet_type] || bet.bet_type}: {bet.pick}
                </span>
                <span className="text-ufc-gold text-xs font-bold">
                  {Math.round(bet.confidence * 100)}% confident
                </span>
              </div>
              <p className="text-gray-400 text-sm">{bet.reasoning}</p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-gray-600 text-sm">No bet recommendations yet.</p>
      )}
    </div>
  );
}
