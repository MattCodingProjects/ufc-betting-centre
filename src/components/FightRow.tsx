import Link from "next/link";

interface FightRowProps {
  id: number;
  eventId: number;
  fighterAName: string;
  fighterARecord: string;
  fighterAProbability: number | null;
  fighterBName: string;
  fighterBRecord: string;
  fighterBProbability: number | null;
  weightClass: string;
}

export default function FightRow({
  id,
  eventId,
  fighterAName,
  fighterARecord,
  fighterAProbability,
  fighterBName,
  fighterBRecord,
  fighterBProbability,
  weightClass,
}: FightRowProps) {
  const probA = fighterAProbability ? Math.round(fighterAProbability * 100) : null;
  const probB = fighterBProbability ? Math.round(fighterBProbability * 100) : null;
  const aFavored = probA && probB ? probA >= probB : null;

  return (
    <Link href={`/events/${eventId}/fights/${id}`}>
      <div className="card cursor-pointer hover:border-ufc-red/50 transition-colors flex items-center justify-between">
        <div className="flex-1 text-center">
          <p className="font-bold text-white text-sm">{fighterAName}</p>
          <p className="text-gray-500 text-xs">{fighterARecord}</p>
          {probA !== null && (
            <p className={`font-bold text-lg ${aFavored ? "probability-positive" : "probability-negative"}`}>
              {probA}%
            </p>
          )}
        </div>
        <div className="px-4">
          <span className="vs-badge">VS</span>
          {weightClass && (
            <p className="text-gray-600 text-xs text-center mt-1">{weightClass}</p>
          )}
        </div>
        <div className="flex-1 text-center">
          <p className="font-bold text-white text-sm">{fighterBName}</p>
          <p className="text-gray-500 text-xs">{fighterBRecord}</p>
          {probB !== null && (
            <p className={`font-bold text-lg ${!aFavored ? "probability-positive" : "probability-negative"}`}>
              {probB}%
            </p>
          )}
        </div>
        <span className="text-gray-600 text-xl ml-4">&rarr;</span>
      </div>
    </Link>
  );
}
