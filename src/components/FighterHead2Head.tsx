import Link from "next/link";

interface FighterSummary {
  id: number;
  name: string;
  record_wins: number;
  record_losses: number;
  record_draws: number;
  photo_url: string | null;
}

interface Props {
  fighterA: FighterSummary;
  fighterB: FighterSummary;
  probabilityA: number | null;
  probabilityB: number | null;
}

export default function FighterHead2Head({ fighterA, fighterB, probabilityA, probabilityB }: Props) {
  const probA = probabilityA ? Math.round(probabilityA * 100) : null;
  const probB = probabilityB ? Math.round(probabilityB * 100) : null;
  const aFavored = probA && probB ? probA >= probB : null;

  function record(f: FighterSummary) {
    return `${f.record_wins}-${f.record_losses}-${f.record_draws}`;
  }

  return (
    <div className="flex items-center justify-around py-6">
      <div className="text-center">
        <div className="w-20 h-20 bg-ufc-border rounded-full mx-auto mb-2 overflow-hidden">
          {fighterA.photo_url && (
            <img src={fighterA.photo_url} alt={fighterA.name} className="w-full h-full object-cover" />
          )}
        </div>
        <Link href={`/fighters/${fighterA.id}`} className="font-black text-white text-lg hover:text-ufc-gold transition-colors">
          {fighterA.name}
        </Link>
        <p className="text-gray-500 text-sm">{record(fighterA)}</p>
        {probA !== null && (
          <p className={`font-black text-2xl ${aFavored ? "text-ufc-teal" : "text-ufc-red"}`}>
            {probA}%
          </p>
        )}
      </div>

      <span className="vs-badge text-3xl">VS</span>

      <div className="text-center">
        <div className="w-20 h-20 bg-ufc-border rounded-full mx-auto mb-2 overflow-hidden">
          {fighterB.photo_url && (
            <img src={fighterB.photo_url} alt={fighterB.name} className="w-full h-full object-cover" />
          )}
        </div>
        <Link href={`/fighters/${fighterB.id}`} className="font-black text-white text-lg hover:text-ufc-gold transition-colors">
          {fighterB.name}
        </Link>
        <p className="text-gray-500 text-sm">{record(fighterB)}</p>
        {probB !== null && (
          <p className={`font-black text-2xl ${!aFavored ? "text-ufc-teal" : "text-ufc-red"}`}>
            {probB}%
          </p>
        )}
      </div>
    </div>
  );
}
