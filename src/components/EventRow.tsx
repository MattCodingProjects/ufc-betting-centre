import Link from "next/link";
import { formatEventDate } from "@/lib/dates";

interface Props {
  index: number;
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  main_event: string | null;
  fight_count: number;
  /**
   * Past-event variant, all optional. Without `variant="past"` the row renders
   * exactly as the upcoming list row. The past row shows the year, the main
   * event result (`resultLine`, e.g. "BRAMBLEWOOD WINS · SUBMISSION R3") and
   * the AI pick tally (`aiCorrect` of `aiTotal` decided fights).
   */
  variant?: "upcoming" | "past";
  resultLine?: string | null;
  aiCorrect?: number;
  aiTotal?: number;
}

function AiTally({ correct, total }: { correct: number; total: number }) {
  if (total === 0) {
    return <span className="text-ufc-gray-2">AI N/A</span>;
  }
  const good = correct * 2 >= total;
  return (
    <span
      className={`inline-block border px-1.5 ${good ? "border-ufc-teal text-ufc-teal" : "border-ufc-red text-ufc-red"}`}
    >
      AI {correct}/{total}
      <span className="sr-only"> picks correct</span>
    </span>
  );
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
  variant = "upcoming",
  resultLine = null,
  aiCorrect = 0,
  aiTotal = 0,
}: Props) {
  if (variant === "past") {
    return (
      <Link href={`/events/${id}`} className="block">
        <div className="border border-ufc-border bg-ufc-dark mb-2 px-4 sm:px-6 py-4 grid grid-cols-[auto_minmax(0,1fr)_auto] sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 sm:gap-6 hover:border-ufc-red transition-colors duration-fast ease-mech cursor-pointer">
          <span className="row-span-2 sm:row-span-1 font-mono text-label-sm text-ufc-gray-2">
            {String(index).padStart(2, "0")}
          </span>
          <div className="min-w-0">
            <div className="font-display text-2xl text-white leading-none tracking-wide break-words">
              {name}
            </div>
            {main_event && (
              <div className="font-body text-body-sm text-ufc-gray-1 mt-1 break-words">
                {main_event} · {venue || location}
              </div>
            )}
            {resultLine && (
              <div className="font-mono text-label-sm text-ufc-teal mt-1 break-words">
                {resultLine}
              </div>
            )}
          </div>
          <div className="col-start-2 row-start-2 sm:col-start-auto sm:row-start-auto font-mono text-label-md text-ufc-gray-2 sm:text-right leading-tight sm:whitespace-nowrap">
            {formatEventDate(date, { year: true })}
            <span className="sm:hidden"> · </span>
            <br className="hidden sm:inline" />
            <span className="text-ufc-gray-1">{fight_count} FIGHTS</span>
            <span className="sm:hidden"> · </span>
            <br className="hidden sm:inline" />
            <span className="inline-block sm:mt-1">
              <AiTally correct={aiCorrect} total={aiTotal} />
            </span>
          </div>
          <span className="col-start-3 row-start-1 row-span-2 sm:col-start-auto sm:row-start-auto sm:row-span-1 text-ufc-red font-display text-2xl">
            →
          </span>
        </div>
      </Link>
    );
  }

  const dateLabel = formatEventDate(date);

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
