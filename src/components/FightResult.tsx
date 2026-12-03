/**
 * Result of a decided fight for the fight page: the RESULT banner and the
 * helpers that turn the fight's result columns into the words the page
 * uses. The copy matches the event page's past results (FightRow):
 * "SUBMISSION · R2 1:12 · D'ARCE CHOKE", "DRAW", "NO CONTEST".
 */

export interface FightResultFields {
  fighter_a_id: number;
  fighter_b_id: number;
  winner_id?: number | null;
  result_method?: string | null;
  result_round?: number | null;
  result_time?: string | null;
  result_detail?: string | null;
}

export interface FightOutcome {
  /** A winner is recorded, or the fight was a draw or no contest. */
  resolved: boolean;
  /** Side of the recorded winner; null for a draw, a no contest or no result. */
  winnerSide: "a" | "b" | null;
  winnerId: number | null;
  /** "SUBMISSION · R2 1:12 · D'ARCE CHOKE"; "FINAL" when only a winner is known; null without a result. */
  label: string | null;
}

export type PickOutcome = "hit" | "miss" | "no-winner";

export function isResolved(f: FightResultFields): boolean {
  return (
    (f.winner_id ?? null) !== null ||
    f.result_method === "Draw" ||
    f.result_method === "No Contest"
  );
}

/** Same wording as the event page's resultLabelFor with detail. */
export function resultLabel(f: FightResultFields): string | null {
  const parts: string[] = [];
  if (f.result_method) parts.push(f.result_method.toUpperCase());
  const roundTime = [f.result_round != null ? `R${f.result_round}` : null, f.result_time || null]
    .filter(Boolean)
    .join(" ");
  if (roundTime) parts.push(roundTime);
  if (f.result_detail && f.result_detail.toUpperCase() !== parts[0]) {
    parts.push(f.result_detail.toUpperCase());
  }
  if (parts.length > 0) return parts.join(" · ");
  return isResolved(f) ? "FINAL" : null;
}

export function fightOutcome(f: FightResultFields): FightOutcome {
  const resolved = isResolved(f);
  const winnerId = f.winner_id ?? null;
  const winnerSide =
    winnerId === null ? null : winnerId === f.fighter_a_id ? "a" : winnerId === f.fighter_b_id ? "b" : null;
  return { resolved, winnerSide, winnerId, label: resolved ? resultLabel(f) : null };
}

/**
 * How a pick on `pickedId` fared: hit or miss once a winner is recorded,
 * "no-winner" for a draw or no contest, null before a result (or without a pick).
 */
export function pickOutcome(outcome: FightOutcome, pickedId: number | null | undefined): PickOutcome | null {
  if (!outcome.resolved || pickedId == null) return null;
  if (outcome.winnerId === null) return "no-winner";
  return pickedId === outcome.winnerId ? "hit" : "miss";
}

/** Text of a pick outcome, e.g. for the AI card and critic rows. */
export function pickOutcomeText(o: PickOutcome, words: { hit: string; miss: string }): string {
  return o === "hit" ? words.hit : o === "miss" ? words.miss : "NO WINNER";
}

/** Tone classes of a pick outcome chip: teal hit, red miss, gray no winner. */
export function pickOutcomeTone(o: PickOutcome): string {
  return o === "hit"
    ? "border-ufc-teal text-ufc-teal"
    : o === "miss"
      ? "border-ufc-red text-ufc-red"
      : "border-ufc-border text-ufc-gray-1";
}

/** Bordered text chip: the outcome is in the words, not in the colour alone. */
export function OutcomeChip({
  outcome,
  words,
  testId,
}: {
  outcome: PickOutcome;
  words: { hit: string; miss: string };
  testId?: string;
}) {
  return (
    <span
      data-testid={testId}
      className={`inline-block border px-1.5 font-mono text-label-sm font-bold whitespace-nowrap ${pickOutcomeTone(outcome)}`}
    >
      {pickOutcomeText(outcome, words)}
    </span>
  );
}

function WinChip() {
  return (
    <span className="inline-flex shrink-0 items-center justify-center bg-ufc-teal text-ufc-black font-display leading-none align-middle w-7 h-7 text-display-sm">
      <span aria-hidden="true">W</span>
      <span className="sr-only">(winner)</span>
    </span>
  );
}

interface BannerProps {
  outcome: FightOutcome;
  fighterAName: string;
  fighterBName: string;
  /** True once the event day is over: an unresolved fight then reads NO RESULT YET. */
  eventPast: boolean;
  /** How the AI pick fared, or null without a pick or a result. */
  aiOutcome: PickOutcome | null;
}

/**
 * RESULT banner for the top of a past fight page. Renders nothing for a
 * fight without a result whose event day is not over, so upcoming pages
 * are unchanged.
 */
export function FightResultBanner({ outcome, fighterAName, fighterBName, eventPast, aiOutcome }: BannerProps) {
  if (!outcome.resolved && !eventPast) return null;
  const winnerName =
    outcome.winnerSide === "a" ? fighterAName : outcome.winnerSide === "b" ? fighterBName : null;
  const method = outcome.label;
  // Draw and No Contest are the whole headline; their label then carries round and time.
  const headline = !outcome.resolved
    ? "NO RESULT YET"
    : winnerName
      ? `${winnerName.toUpperCase()} WINS`
      : (method?.split(" · ")[0] ?? "FINAL");
  const detail = !outcome.resolved
    ? "THE RESULT IS NOT IN THE DATABASE YET."
    : winnerName
      ? method
      : method?.split(" · ").slice(1).join(" · ") || null;

  return (
    <section
      aria-labelledby="fight-result-title"
      data-testid="fight-result"
      className="border-2 border-ufc-gold bg-ufc-dark px-5 py-4 mb-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="fight-result-title" className="font-mono text-label-sm text-ufc-gold">
          RESULT
        </h2>
        {aiOutcome && (
          <span className="font-mono text-label-sm text-ufc-gray-1">
            AI PICK <OutcomeChip outcome={aiOutcome} words={{ hit: "HIT", miss: "MISS" }} />
          </span>
        )}
      </div>
      <p className="flex items-center gap-3 mt-2 min-w-0">
        {winnerName && <WinChip />}
        <span className="min-w-0 break-words font-display text-display-md text-white leading-[0.95]">
          {headline}
        </span>
      </p>
      {detail && <p className="font-mono text-label-md text-ufc-gray-1 mt-2 break-words">{detail}</p>}
    </section>
  );
}
