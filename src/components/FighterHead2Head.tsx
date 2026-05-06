import Link from "next/link";
import FighterPhoto from "./FighterPhoto";

interface FighterSummary {
  id: number;
  name: string;
  record_wins: number;
  record_losses: number;
  record_draws: number;
  photo_url: string | null;
  nickname?: string | null;
}

interface Props {
  fighterA: FighterSummary;
  fighterB: FighterSummary;
  probabilityA: number | null;
  probabilityB: number | null;
  contextLabelA?: string;
  contextLabelB?: string;
}

export default function FighterHead2Head({
  fighterA,
  fighterB,
  probabilityA,
  probabilityB,
  contextLabelA = "FIGHTER A",
  contextLabelB = "FIGHTER B",
}: Props) {
  const probA = probabilityA ? Math.round(probabilityA * 100) : null;
  const probB = probabilityB ? Math.round(probabilityB * 100) : null;
  const aFavored = probA !== null && probB !== null ? probA >= probB : null;

  function record(f: FighterSummary) {
    return `${f.record_wins}-${f.record_losses}-${f.record_draws}`;
  }

  return (
    <div className="border-2 border-white bg-ufc-dark">
      <div className="grid grid-cols-2">
        {/* Fighter A */}
        <div className="grid grid-cols-[200px_1fr] border-r-2 border-ufc-border-soft">
          <div className="bg-ufc-darker h-[240px] overflow-hidden">
            <FighterPhoto
              src={fighterA.photo_url}
              alt={fighterA.name}
              inColor={aFavored === true}
            />
          </div>
          <div className="p-5">
            <div className="font-mono text-[10px] text-ufc-gray-2 tracking-wider">
              {contextLabelA.toUpperCase()}
            </div>
            <Link href={`/fighters/${fighterA.id}`}>
              <div className="font-display text-[38px] text-white leading-[0.95] mt-1.5 hover:text-ufc-gold transition-colors">
                {fighterA.name.toUpperCase()}
              </div>
            </Link>
            <div className="font-mono text-[11px] text-ufc-gray-1 mt-0.5">
              {record(fighterA)}
              {fighterA.nickname && ` · ${fighterA.nickname.toUpperCase()}`}
            </div>
            {probA !== null ? (
              <>
                <div
                  className={`font-display text-[90px] leading-[0.85] mt-3.5 tracking-tighter ${aFavored ? "text-ufc-teal" : "text-ufc-gray-1"}`}
                >
                  {probA}
                  <span className="text-[42px]">%</span>
                </div>
                <div className="font-mono text-[10px] text-ufc-gray-2 mt-1.5 tracking-wider">
                  AI WIN PROBABILITY
                </div>
              </>
            ) : (
              <div className="font-mono text-[10px] text-ufc-gray-2 mt-3.5 tracking-wider">
                NO PREDICTION
              </div>
            )}
          </div>
        </div>

        {/* Fighter B */}
        <div className="grid grid-cols-[1fr_200px]">
          <div className="p-5 text-right">
            <div className="font-mono text-[10px] text-ufc-gray-2 tracking-wider">
              {contextLabelB.toUpperCase()}
            </div>
            <Link href={`/fighters/${fighterB.id}`}>
              <div className="font-display text-[38px] text-white leading-[0.95] mt-1.5 hover:text-ufc-gold transition-colors">
                {fighterB.name.toUpperCase()}
              </div>
            </Link>
            <div className="font-mono text-[11px] text-ufc-gray-1 mt-0.5">
              {record(fighterB)}
              {fighterB.nickname && ` · ${fighterB.nickname.toUpperCase()}`}
            </div>
            {probB !== null ? (
              <>
                <div
                  className={`font-display text-[90px] leading-[0.85] mt-3.5 tracking-tighter ${aFavored === false ? "text-ufc-teal" : "text-ufc-gray-1"}`}
                >
                  {probB}
                  <span className="text-[42px]">%</span>
                </div>
                <div className="font-mono text-[10px] text-ufc-gray-2 mt-1.5 tracking-wider">
                  AI WIN PROBABILITY
                </div>
              </>
            ) : (
              <div className="font-mono text-[10px] text-ufc-gray-2 mt-3.5 tracking-wider">
                NO PREDICTION
              </div>
            )}
          </div>
          <div className="bg-ufc-darker h-[240px] overflow-hidden">
            <FighterPhoto
              src={fighterB.photo_url}
              alt={fighterB.name}
              inColor={aFavored === false}
            />
          </div>
        </div>
      </div>
      <div className="border-t-2 border-ufc-border-soft bg-ufc-darker py-2 text-center font-display text-2xl text-ufc-red tracking-[4px]">
        VS
      </div>
    </div>
  );
}
