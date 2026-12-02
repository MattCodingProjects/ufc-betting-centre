/**
 * Shared SQL for classing events as past or current by their stored date.
 *
 * Event dates are date-only "YYYY-MM-DD" strings. The scraper stores '' (or
 * NULL) for a card whose date is not announced yet (TBA); such a card has not
 * happened, so it is current/upcoming, never past. An event counts as past
 * from two days after its date (SQLite `date('now')` is UTC), which leaves
 * the event day itself and the day after on the current list for every time
 * zone. This matches eventDayState in src/lib/dates.ts, which treats an
 * unknown date as upcoming.
 *
 * Use these fragments in every route that splits events by date so the
 * events list, the archive, event pages, critic picks, parlay options and
 * fighter pages always agree.
 */

/** SQL expression: the event dated by `column` is past (1) or not (0). */
export function eventIsPastSql(column = "e.date"): string {
  return `(${column} IS NOT NULL AND ${column} != '' AND ${column} < date('now', '-1 day'))`;
}

/** SQL expression: the event is current or upcoming, including TBA dates. */
export function eventIsCurrentSql(column = "e.date"): string {
  return `(${column} IS NULL OR ${column} = '' OR ${column} >= date('now', '-1 day'))`;
}

/**
 * ORDER BY terms for current events: soonest first, TBA cards (no date)
 * after every dated card, then by id for a stable order.
 */
export function currentEventsOrderSql(column = "e.date", id = "e.id"): string {
  return `(${column} IS NULL OR ${column} = '') ASC, ${column} ASC, ${id} ASC`;
}

/** Past and current fragments for the usual `events e` alias. */
export const EVENT_IS_PAST = eventIsPastSql();
export const EVENT_IS_CURRENT = eventIsCurrentSql();

/**
 * SQLite datetime modifier for when an event starts on its stored date
 * (UTC). Events store a date only; 22:00 UTC is about when early prelims
 * start for a US evening card. Odds snapshots captured before
 * `datetime(e.date, EVENT_START_OFFSET)` make up the closing line (the
 * accuracy market baseline and the bet ledger's CLV both use it). For a TBA
 * date (empty or NULL) the expression is NULL, so nothing counts as closing.
 */
export const EVENT_START_OFFSET = "+22 hours";
