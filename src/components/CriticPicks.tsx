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
}

export default function CriticPicks({ picks, fighterAId, fighterAName, fighterBName }: Props) {
  const forA = picks.filter((p) => p.picked_fighter_id === fighterAId).length;
  const forB = picks.length - forA;

  return (
    <div className="card-section border-ufc-red">
      <h3 className="label-text text-ufc-red mb-3">Critic Picks</h3>
      {picks.length > 0 ? (
        <>
          <p className="text-white font-bold mb-3">
            {forA}-{forB} {forA > forB ? fighterAName : fighterBName}
          </p>
          <div className="space-y-2">
            {picks.map((pick) => (
              <div key={pick.source_name} className="flex items-center justify-between text-sm">
                <span className="text-gray-400">{pick.source_name}</span>
                <span
                  className={
                    pick.picked_fighter_id === fighterAId
                      ? "text-ufc-teal font-bold"
                      : "text-ufc-red font-bold"
                  }
                >
                  {pick.picked_fighter_id === fighterAId ? fighterAName : fighterBName}
                </span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p className="text-gray-600 text-sm">No critic picks available yet.</p>
      )}
    </div>
  );
}
