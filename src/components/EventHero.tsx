import Link from "next/link";
import CountdownTimer from "./CountdownTimer";
import FighterPhoto from "./FighterPhoto";

interface Props {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  main_event: string | null;
  fight_count: number;
  fighter_a_photo?: string | null;
  fighter_b_photo?: string | null;
  fighter_a_name?: string | null;
  fighter_b_name?: string | null;
  ai_pick_count?: number;
  recommended_bet_count?: number;
}

export default function EventHero({
  id,
  name,
  date,
  venue,
  location,
  main_event,
  fight_count,
  fighter_a_photo = null,
  fighter_b_photo = null,
  fighter_a_name = null,
  fighter_b_name = null,
  ai_pick_count = 0,
  recommended_bet_count = 0,
}: Props) {
  const dateLabel = new Date(date)
    .toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    })
    .toUpperCase();

  return (
    <Link href={`/events/${id}`}>
      <div className="border-2 border-white bg-ufc-dark mb-4 grid grid-cols-[1.4fr_1.4fr_1fr] hover:border-ufc-red transition-colors cursor-pointer">
        {/* Left: info */}
        <div className="p-6 border-r-2 border-ufc-border-soft">
          <div className="flex items-center gap-2.5">
            <span className="bg-ufc-red text-white px-2.5 py-[3px] font-mono text-[10px] font-bold tracking-[2px]">
              NEXT
            </span>
            <span className="font-mono text-[11px] text-ufc-gray-2">
              {dateLabel} · {(venue || location).toUpperCase()}
            </span>
          </div>
          <div className="font-display text-[54px] text-white leading-[0.95] mt-2.5 tracking-wider">
            {name}
          </div>
          {main_event && (
            <div className="font-body text-sm text-ufc-gray-1 mt-2 leading-relaxed">
              Main event —{" "}
              <span className="text-white font-bold">{main_event}</span>
            </div>
          )}
          <div className="flex flex-col gap-2 mt-4 font-mono text-[10px] text-ufc-gray-2 tracking-wider">
            <span>
              <span className="text-white font-bold">{fight_count}</span> FIGHTS
            </span>
            <span>
              <span className="text-ufc-teal font-bold">{ai_pick_count}</span>{" "}
              AI PICKS
            </span>
            <span>
              <span className="text-ufc-gold font-bold">
                {recommended_bet_count}
              </span>{" "}
              RECOMMENDED BETS
            </span>
          </div>
        </div>

        {/* Middle: fighter photos */}
        <div className="grid grid-cols-2 border-r-2 border-ufc-border-soft relative bg-ufc-darker">
          <div className="relative overflow-hidden h-full">
            <FighterPhoto src={fighter_a_photo} alt={fighter_a_name ?? "Fighter A"} inColor />
            {fighter_a_name && (
              <div className="absolute bottom-2 left-2.5 font-display text-lg text-white leading-none drop-shadow-[0_1px_4px_#000]">
                {fighter_a_name.toUpperCase()}
              </div>
            )}
          </div>
          <div className="relative overflow-hidden h-full">
            <FighterPhoto src={fighter_b_photo} alt={fighter_b_name ?? "Fighter B"} inColor />
            {fighter_b_name && (
              <div className="absolute bottom-2 right-2.5 font-display text-lg text-white leading-none drop-shadow-[0_1px_4px_#000]">
                {fighter_b_name.toUpperCase()}
              </div>
            )}
          </div>
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-ufc-red text-white font-display text-3xl px-3 py-1 leading-none">
            VS
          </div>
        </div>

        {/* Right: countdown */}
        <div className="bg-ufc-darker p-6 flex flex-col justify-center">
          <div className="font-mono text-[10px] text-ufc-gold tracking-[2px]">
            COUNTDOWN
          </div>
          <div className="mt-1.5">
            <CountdownTimer targetDate={date} size="lg" />
          </div>
          <div className="font-mono text-[11px] text-ufc-gray-2 mt-2.5">
            → ENTER FIGHT CARD
          </div>
        </div>
      </div>
    </Link>
  );
}
