import Link from "next/link";

interface Props {
  index: number;
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  main_event: string | null;
  fight_count: number;
}

export default function EventRow({
  index,
  id,
  name,
  date,
  venue,
  location,
  main_event,
  fight_count,
}: Props) {
  const dateLabel = new Date(date)
    .toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    })
    .toUpperCase();

  return (
    <Link href={`/events/${id}`} className="block">
      <div className="border border-ufc-border bg-ufc-dark mb-2 px-4 sm:px-6 py-4 grid grid-cols-[auto_1fr_auto_auto] items-center gap-3 sm:gap-6 hover:border-ufc-red transition-colors duration-fast ease-mech cursor-pointer">
        <span className="font-mono text-label-sm text-ufc-gray-2">
          {String(index).padStart(2, "0")}
        </span>
        <div>
          <div className="font-display text-2xl text-white leading-none tracking-wide">
            {name}
          </div>
          {main_event && (
            <div className="font-body text-body-sm text-ufc-gray-1 mt-1">
              {main_event} · {venue || location}
            </div>
          )}
        </div>
        <div className="font-mono text-label-md text-ufc-gray-2 text-right leading-tight">
          {dateLabel}
          <br />
          <span className="text-ufc-gray-1">{fight_count} FIGHTS</span>
        </div>
        <span className="text-ufc-red font-display text-2xl">→</span>
      </div>
    </Link>
  );
}
