import Link from "next/link";
import CountdownTimer from "./CountdownTimer";

interface EventCardProps {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  main_event: string | null;
  fight_count: number;
  isNext: boolean;
}

export default function EventCard({
  id,
  name,
  date,
  venue,
  location,
  main_event,
  fight_count,
  isNext,
}: EventCardProps) {
  const formattedDate = new Date(date).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  return (
    <Link href={`/events/${id}`}>
      <div
        className={`card cursor-pointer hover:border-ufc-red/50 transition-colors ${
          isNext ? "border-ufc-red border-2" : ""
        }`}
      >
        <div className="flex justify-between items-center">
          <div>
            <h3
              className={`font-black text-lg ${
                isNext ? "text-ufc-red" : "text-white"
              }`}
            >
              {name}
            </h3>
            <p className={`text-sm ${isNext ? "text-ufc-gold" : "text-gray-500"}`}>
              {formattedDate} &bull; {venue || location}
            </p>
            {main_event && (
              <p className="text-white text-sm mt-1">Main: {main_event}</p>
            )}
          </div>
          <div className="text-right">
            <CountdownTimer targetDate={date} />
            {fight_count > 0 && (
              <p className="text-ufc-teal text-xs mt-1">{fight_count} fights</p>
            )}
            <span className="text-ufc-red text-xl mt-2 block">&rarr;</span>
          </div>
        </div>
      </div>
    </Link>
  );
}
