import Link from "next/link";
import FighterPhoto from "@/components/FighterPhoto";

interface Props {
  id: number;
  eventId: number;
  index?: number;
  contextLabel?: string;
  fighterAName: string;
  fighterARecord: string;
  fighterAProbability: number | null;
  fighterAPhoto?: string | null;
  fighterBName: string;
  fighterBRecord: string;
  fighterBProbability: number | null;
  fighterBPhoto?: string | null;
  weightClass: string;
  recommendedBetPick?: string | null;
  recommendedBetConfidence?: number | null;
  variant?: "full" | "compact";
  /**
   * Result props, all optional. Without them the row renders exactly as the
   * upcoming card. `winnerSide` marks the winner with a W chip and dims the
   * loser; `resultLabel` (e.g. "SUBMISSION · R3 4:25", "DRAW") shows the
   * result; `aiCorrect` (null when the AI made no pick or the fight has no
   * winner) shows whether the AI pick won.
   */
  winnerSide?: "a" | "b" | null;
  resultLabel?: string | null;
  aiCorrect?: boolean | null;
}

function WinChip({ size }: { size: "sm" | "md" }) {
  const box = size === "md" ? "w-7 h-7 text-display-sm" : "w-5 h-5 text-base";
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center bg-ufc-teal text-ufc-black font-display leading-none align-middle ${box}`}
    >
      <span aria-hidden="true">W</span>
      <span className="sr-only">(winner)</span>
    </span>
  );
}

function AiResult({ correct }: { correct: boolean }) {
  return correct ? (
    <span className="font-mono text-label-md text-ufc-teal whitespace-nowrap">
      AI <span aria-hidden="true">✓</span>
      <span className="sr-only">pick correct</span>
    </span>
  ) : (
    <span className="font-mono text-label-md text-ufc-red whitespace-nowrap">
      AI <span aria-hidden="true">✗</span>
      <span className="sr-only">pick wrong</span>
    </span>
  );
}

export default function FightRow({
  id,
  eventId,
  index,
  contextLabel,
  fighterAName,
  fighterARecord,
  fighterAProbability,
  fighterAPhoto = null,
  fighterBName,
  fighterBRecord,
  fighterBProbability,
  fighterBPhoto = null,
  weightClass,
  recommendedBetPick = null,
  recommendedBetConfidence = null,
  variant = "full",
  winnerSide = null,
  resultLabel = null,
  aiCorrect = null,
}: Props) {
  const probA = fighterAProbability
    ? Math.round(fighterAProbability * 100)
    : null;
  const probB = fighterBProbability
    ? Math.round(fighterBProbability * 100)
    : null;
  const aFavored = probA !== null && probB !== null ? probA >= probB : null;
  const hasResult = winnerSide !== null || resultLabel !== null;
  const aWon = winnerSide === "a";
  const bWon = winnerSide === "b";
  const aLost = bWon;
  const bLost = aWon;

  if (variant === "compact") {
    const showProb = aFavored === null ? null : aFavored ? probA : probB;
    return (
      <Link href={`/events/${eventId}/fights/${id}`} className="block">
        <div className="border border-ufc-border bg-ufc-dark mb-1.5 px-4 sm:px-5 py-3.5 grid grid-cols-[auto_1fr_auto_auto_auto] items-center gap-3 sm:gap-4 transition-colors duration-fast ease-mech hover:border-ufc-red cursor-pointer">
          {index !== undefined && (
            <span className="font-mono text-label-sm text-ufc-gray-2">
              {String(index).padStart(2, "0")}
            </span>
          )}
          {hasResult ? (
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-2">
                  {aWon && <WinChip size="sm" />}
                  <span
                    className={`font-display text-lg leading-none ${aLost ? "text-ufc-gray-2" : "text-white"}`}
                  >
                    {fighterAName.toUpperCase()}
                  </span>
                </span>
                <span className="font-mono text-label-sm text-ufc-red">VS</span>
                <span className="inline-flex items-center gap-2">
                  {bWon && <WinChip size="sm" />}
                  <span
                    className={`font-display text-lg leading-none ${bLost ? "text-ufc-gray-2" : "text-white"}`}
                  >
                    {fighterBName.toUpperCase()}
                  </span>
                </span>
              </div>
              {resultLabel && (
                <div className="font-mono text-label-sm text-ufc-gray-1 mt-1">
                  {resultLabel}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <span
                className={`font-display text-lg leading-none ${aFavored ? "text-white" : "text-ufc-gray-1"}`}
              >
                {fighterAName.toUpperCase()}
              </span>
              <span className="font-mono text-label-sm text-ufc-red">VS</span>
              <span
                className={`font-display text-lg leading-none ${aFavored === false ? "text-white" : "text-ufc-gray-1"}`}
              >
                {fighterBName.toUpperCase()}
              </span>
            </div>
          )}
          <span className="hidden sm:inline font-mono text-label-sm text-ufc-gray-2">
            {weightClass.toUpperCase()}
          </span>
          {hasResult && aiCorrect !== null ? (
            <AiResult correct={aiCorrect} />
          ) : showProb !== null ? (
            <span className="font-display text-display-sm text-ufc-green leading-none">
              {showProb}%
            </span>
          ) : (
            <span className="font-mono text-label-sm text-ufc-gray-2">
              <span aria-hidden="true">-</span>
              <span className="sr-only">no AI pick</span>
            </span>
          )}
          <span className="text-ufc-red font-display text-lg">→</span>
        </div>
      </Link>
    );
  }

  return (
    <Link href={`/events/${eventId}/fights/${id}`} className="block">
      <div className="border-2 border-white bg-ufc-dark mb-2.5 transition-colors duration-fast ease-mech hover:border-ufc-red cursor-pointer">
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-stretch">
          <div className="p-5 sm:border-r-2 border-ufc-border-soft grid grid-cols-1 md:grid-cols-[1fr_auto] gap-4 items-end">
            <div>
              <div className="font-mono text-label-sm text-ufc-gray-2">
                {contextLabel
                  ? `${contextLabel.toUpperCase()}  ·  ${weightClass.toUpperCase()}`
                  : weightClass.toUpperCase()}
              </div>
              <div
                className={`font-display text-display-md leading-[0.95] mt-1.5 ${aLost ? "text-ufc-gray-2" : "text-white"}`}
              >
                {aWon && (
                  <span className="mr-2">
                    <WinChip size="md" />
                  </span>
                )}
                {fighterAName.toUpperCase()}
              </div>
              <div
                className={`font-mono text-label-sm mt-0.5 ${aLost ? "text-ufc-gray-2" : "text-ufc-gray-1"}`}
              >
                {fighterARecord}
              </div>
              {probA !== null ? (
                <div
                  className={`font-display text-[78px] leading-[0.9] mt-3.5 tracking-tighter ${aFavored ? "text-ufc-green" : "text-ufc-gray-1"}`}
                >
                  {probA}
                  <span className="text-4xl">%</span>
                </div>
              ) : (
                <div className="font-mono text-label-sm text-ufc-gray-2 mt-3.5">
                  NO PREDICTION
                </div>
              )}
            </div>
            <div className="hidden md:block md:w-[100px] md:h-[120px] lg:w-[160px] lg:h-[180px] self-end overflow-hidden">
              <FighterPhoto
                src={fighterAPhoto}
                alt={fighterAName}
                inColor={hasResult ? aWon : aFavored === true}
                className="w-full h-full object-cover"
              />
            </div>
          </div>
          <div className="flex items-center justify-center px-3.5 py-2 sm:py-0 bg-ufc-darker">
            <div className="text-ufc-red font-display text-2xl">VS</div>
          </div>
          <div className="p-5 grid grid-cols-1 md:grid-cols-[auto_1fr] gap-4 items-end">
            <div className="hidden md:block md:w-[100px] md:h-[120px] lg:w-[160px] lg:h-[180px] self-end overflow-hidden">
              <FighterPhoto
                src={fighterBPhoto}
                alt={fighterBName}
                inColor={hasResult ? bWon : aFavored === false}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="text-right">
              <div className="font-mono text-label-sm text-ufc-gray-2">
                &nbsp;
              </div>
              <div
                className={`font-display text-display-md leading-[0.95] mt-1.5 ${bLost ? "text-ufc-gray-2" : "text-white"}`}
              >
                {fighterBName.toUpperCase()}
                {bWon && (
                  <span className="ml-2">
                    <WinChip size="md" />
                  </span>
                )}
              </div>
              <div
                className={`font-mono text-label-sm mt-0.5 ${bLost ? "text-ufc-gray-2" : "text-ufc-gray-1"}`}
              >
                {fighterBRecord}
              </div>
              {probB !== null ? (
                <div
                  className={`font-display text-[78px] leading-[0.9] mt-3.5 tracking-tighter ${aFavored === false ? "text-ufc-green" : "text-ufc-gray-1"}`}
                >
                  {probB}
                  <span className="text-4xl">%</span>
                </div>
              ) : (
                <div className="font-mono text-label-sm text-ufc-gray-2 mt-3.5">
                  NO PREDICTION
                </div>
              )}
            </div>
          </div>
        </div>
        {hasResult && (
          <div className="border-t-2 border-ufc-border-soft px-5 py-3 flex flex-wrap justify-between items-center gap-x-4 gap-y-1 bg-[#0f0f0f]">
            <div className="font-mono text-label-sm min-w-0">
              <span className="text-ufc-gold">RESULT</span>
              {resultLabel && (
                <>
                  <span className="text-ufc-gray-2"> · </span>
                  <span className="text-white">{resultLabel}</span>
                </>
              )}
            </div>
            {aiCorrect !== null && <AiResult correct={aiCorrect} />}
          </div>
        )}
        {recommendedBetPick && (
          <div className="border-t-2 border-ufc-border-soft px-5 py-3 flex justify-between items-center bg-[#0f0f0f]">
            <div>
              <div className="font-mono text-label-sm text-ufc-gold">
                RECOMMENDED BET
              </div>
              <div className="font-display text-lg text-white mt-0.5">
                {recommendedBetPick.toUpperCase()}
              </div>
            </div>
            <div className="flex items-center gap-3.5">
              {recommendedBetConfidence !== null &&
                recommendedBetConfidence !== undefined && (
                  <div className="font-mono text-2xl text-ufc-green font-extrabold">
                    {Math.round(recommendedBetConfidence * 100)}%
                  </div>
                )}
              <div className="text-ufc-red font-display text-2xl">→</div>
            </div>
          </div>
        )}
      </div>
    </Link>
  );
}
