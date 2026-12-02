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
  /** False hides the AI win probability block (e.g. on the compare page). */
  showProbability?: boolean;
}

export default function FighterHead2Head({
  fighterA,
  fighterB,
  probabilityA,
  probabilityB,
  contextLabelA = "FIGHTER A",
  contextLabelB = "FIGHTER B",
  showProbability = true,
}: Props) {
  const probA = showProbability && probabilityA != null ? Math.round(probabilityA * 100) : null;
  const probB = showProbability && probabilityB != null ? Math.round(probabilityB * 100) : null;
  const aFavored = probA !== null && probB !== null ? probA >= probB : null;

  function record(f: FighterSummary) {
    return `${f.record_wins}-${f.record_losses}-${f.record_draws}`;
  }

  return (
    <div className="border-2 border-white bg-ufc-dark">
      <div className="grid grid-cols-1 lg:grid-cols-2">
        {/* Fighter A */}
        <div className="grid grid-cols-[min(120px,32vw)_minmax(0,1fr)] sm:grid-cols-[200px_minmax(0,1fr)] border-b-2 lg:border-b-0 lg:border-r-2 border-ufc-border-soft">
          <div className="bg-ufc-darker h-[180px] sm:h-[240px] overflow-hidden">
            <FighterPhoto
              src={fighterA.photo_url}
              alt={fighterA.name}
              inColor={aFavored === true}
            />
          </div>
          <div className="p-5">
            <div className="font-mono text-label-sm text-ufc-gray-2">
              {contextLabelA.toUpperCase()}
            </div>
            <Link href={`/fighters/${fighterA.id}`} className="block">
              <div className="break-words font-display text-[28px] sm:text-[38px] text-white leading-[0.95] mt-1.5 hover:text-ufc-gold duration-fast ease-mech transition-colors">
                {fighterA.name.toUpperCase()}
              </div>
            </Link>
            <div className="font-mono text-body-sm text-ufc-gray-1 mt-0.5">
              {record(fighterA)}
              {fighterA.nickname && ` · ${fighterA.nickname.toUpperCase()}`}
            </div>
            {!showProbability ? null : probA !== null ? (
              <>
                <div
                  className={`font-display text-[90px] leading-[0.85] mt-4 tracking-tighter ${aFavored ? "text-ufc-teal" : "text-ufc-gray-1"}`}
                >
                  {probA}
                  <span className="text-[42px]">%</span>
                </div>
                <div className="font-mono text-label-sm text-ufc-gray-2 mt-1.5">
                  AI WIN PROBABILITY
                </div>
              </>
            ) : (
              <div className="font-mono text-label-sm text-ufc-gray-2 mt-4">
                NO PREDICTION
              </div>
            )}
          </div>
        </div>

        {/* Fighter B */}
        <div className="grid grid-cols-[minmax(0,1fr)_min(120px,32vw)] sm:grid-cols-[minmax(0,1fr)_200px]">
          <div className="p-5 text-right">
            <div className="font-mono text-label-sm text-ufc-gray-2">
              {contextLabelB.toUpperCase()}
            </div>
            <Link href={`/fighters/${fighterB.id}`} className="block">
              <div className="break-words font-display text-[28px] sm:text-[38px] text-white leading-[0.95] mt-1.5 hover:text-ufc-gold duration-fast ease-mech transition-colors">
                {fighterB.name.toUpperCase()}
              </div>
            </Link>
            <div className="font-mono text-body-sm text-ufc-gray-1 mt-0.5">
              {record(fighterB)}
              {fighterB.nickname && ` · ${fighterB.nickname.toUpperCase()}`}
            </div>
            {!showProbability ? null : probB !== null ? (
              <>
                <div
                  className={`font-display text-[90px] leading-[0.85] mt-4 tracking-tighter ${aFavored === false ? "text-ufc-teal" : "text-ufc-gray-1"}`}
                >
                  {probB}
                  <span className="text-[42px]">%</span>
                </div>
                <div className="font-mono text-label-sm text-ufc-gray-2 mt-1.5">
                  AI WIN PROBABILITY
                </div>
              </>
            ) : (
              <div className="font-mono text-label-sm text-ufc-gray-2 mt-4">
                NO PREDICTION
              </div>
            )}
          </div>
          <div className="bg-ufc-darker h-[180px] sm:h-[240px] overflow-hidden">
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
