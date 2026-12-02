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
  moneyline: "MONEYLINE",
  method: "METHOD",
  rounds: "ROUNDS",
  parlay: "PARLAY",
};

export default function RecommendedBet({ bets }: Props) {
  if (bets.length === 0) {
    return (
      <p className="font-mono text-label-md text-ufc-gray-2">
        NO BET RECOMMENDATIONS YET.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      {bets.map((bet, i) => {
        const primary = i === 0;
        return (
          <div
            key={bet.id}
            className={
              primary
                ? "border border-ufc-gold p-4 bg-[#0f0d05]"
                : "border border-ufc-border p-4"
            }
          >
            <div
              className={`font-mono text-label-sm ${primary ? "text-ufc-gold" : "text-ufc-gray-2"}`}
            >
              {primary ? "PRIMARY · " : ""}
              {BET_TYPE_LABELS[bet.bet_type] || bet.bet_type.toUpperCase()}
            </div>
            <div className="font-display text-display-sm text-white mt-1 leading-none">
              {bet.pick.toUpperCase()}
            </div>
            <p className="font-body text-body-sm text-ufc-gray-1 mt-2 leading-relaxed">
              {bet.reasoning}
            </p>
            <div className="font-mono text-display-sm text-ufc-teal font-extrabold mt-3">
              {Math.round(bet.confidence * 100)}%
            </div>
          </div>
        );
      })}
    </div>
  );
}
