/**
 * Event dates are stored as date-only strings ("YYYY-MM-DD"). `new Date("2026-12-12")`
 * parses those as UTC midnight, which shows the previous day for anyone west of UTC.
 * These helpers treat an event date as a calendar day in the viewer's local time zone.
 */

export type EventDayState = "upcoming" | "today" | "past";

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})/;

/** Local midnight of the event day, or null when the date is empty or unparseable. */
export function parseEventDate(date: string | null | undefined): Date | null {
  if (!date) return null;
  const m = DATE_ONLY.exec(date.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const parsed = new Date(year, month - 1, day);
  // Reject rollovers such as 2026-02-31.
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return parsed;
}

/** "SAT, DEC 12" (or "SAT, DEC 12, 2026" with `year`). Empty dates read "DATE TBA". */
export function formatEventDate(
  date: string | null | undefined,
  { year = false }: { year?: boolean } = {}
): string {
  const parsed = parseEventDate(date);
  if (!parsed) return "DATE TBA";
  return parsed
    .toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      ...(year ? { year: "numeric" as const } : {}),
    })
    .toUpperCase();
}

/**
 * Where the event day sits relative to `now` in local time. An unknown date is
 * treated as upcoming, since a card without a date has not happened yet.
 */
export function eventDayState(
  date: string | null | undefined,
  now: Date | number = new Date()
): EventDayState {
  const start = parseEventDate(date);
  if (!start) return "upcoming";
  const nowMs = typeof now === "number" ? now : now.getTime();
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  if (nowMs < start.getTime()) return "upcoming";
  if (nowMs < end.getTime()) return "today";
  return "past";
}
