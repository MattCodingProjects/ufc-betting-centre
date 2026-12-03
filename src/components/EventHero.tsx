import Link from "next/link";
import CountdownTimer from "./CountdownTimer";
import FighterPhoto from "./FighterPhoto";
import { eventDayState, formatEventDate } from "@/lib/dates";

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
  /**
   * Value spots on this card (positive EV and an edge shown as +2 points or
   * more, see /api/value), linking to /value filtered to this card.
   * Omitted: no value line. null (loading) or 0: the line's height is kept
   * but left blank, so the hero does not grow when the count arrives.
   */
  value_spot_count?: number | null;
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
  value_spot_count,
}: Props) {
  const dateLabel = formatEventDate(date);
  const countdownLabel =
    eventDayState(date) === "upcoming" ? "COUNTDOWN" : "STATUS";

  return (
    // The event name's link covers the card (its ::after spans it); the value
    // spots link sits above it, so no link is nested in another.
    <div className="relative">
      <div className="border-2 border-white bg-ufc-dark mb-4 grid grid-cols-1 md:grid-cols-[1.4fr_1.4fr_1fr] hover:border-ufc-red transition-colors duration-fast ease-mech cursor-pointer">
        {/* Left: info */}
        <div className="p-6 border-b-2 md:border-b-0 md:border-r-2 border-ufc-border-soft">
          <div className="flex items-center gap-3">
            <span className="bg-ufc-red-deep text-white px-3 py-1 font-mono text-label-sm font-bold">
              NEXT
            </span>
            <span className="font-mono text-label-sm text-ufc-gray-2">
              {dateLabel} · {(venue || location).toUpperCase()}
            </span>
          </div>
          <div className="font-display text-[40px] sm:text-[54px] text-white leading-[0.95] mt-3 tracking-wider">
            <Link href={`/events/${id}`} className="after:absolute after:inset-0 after:z-[1] after:content-['']">
              {name}
            </Link>
          </div>
          {main_event && (
            <div className="font-body text-body text-ufc-gray-1 mt-2 leading-relaxed">
              Main event:{" "}
              <span className="text-white font-bold">{main_event}</span>
            </div>
          )}
          <div className="flex flex-col gap-2 mt-4 font-mono text-label-sm text-ufc-gray-2">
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
            {value_spot_count !== undefined &&
              (value_spot_count !== null && value_spot_count > 0 ? (
                <Link
                  href={`/value?event=${id}&min=2`}
                  data-testid="hero-value-spots"
                  className="relative z-[2] self-start underline underline-offset-2 transition-colors duration-fast ease-mech hover:text-white"
                >
                  <span className="text-ufc-teal font-bold">{value_spot_count}</span>{" "}
                  {value_spot_count === 1 ? "VALUE SPOT" : "VALUE SPOTS"}
                </Link>
              ) : (
                <span aria-hidden="true">&nbsp;</span>
              ))}
          </div>
        </div>

        {/* Middle: fighter photos */}
        <div className="grid grid-cols-2 min-h-[200px] md:min-h-0 border-b-2 md:border-b-0 md:border-r-2 border-ufc-border-soft relative bg-ufc-darker">
          <div className="relative overflow-hidden h-full">
            <FighterPhoto src={fighter_a_photo} alt={fighter_a_name ? "" : "Fighter A"} inColor />
            {fighter_a_name && (
              <div className="absolute bottom-2 left-3 font-display text-lg text-white leading-none drop-shadow-[0_1px_4px_#000]">
                {fighter_a_name.toUpperCase()}
              </div>
            )}
          </div>
          <div className="relative overflow-hidden h-full">
            <FighterPhoto src={fighter_b_photo} alt={fighter_b_name ? "" : "Fighter B"} inColor />
            {fighter_b_name && (
              <div className="absolute bottom-2 right-3 font-display text-lg text-white leading-none drop-shadow-[0_1px_4px_#000]">
                {fighter_b_name.toUpperCase()}
              </div>
            )}
          </div>
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-ufc-red text-white font-display text-display-md px-3 py-1 leading-none">
            VS
          </div>
        </div>

        {/* Right: countdown */}
        <div className="bg-ufc-darker p-6 flex flex-col justify-center">
          <div className="font-mono text-label-sm text-ufc-gold">
            {countdownLabel}
          </div>
          <div className="mt-2">
            <CountdownTimer targetDate={date} size="lg" />
          </div>
          <div className="font-mono text-label-sm text-ufc-gray-2 mt-3">
            → ENTER FIGHT CARD
          </div>
        </div>
      </div>
    </div>
  );
}
