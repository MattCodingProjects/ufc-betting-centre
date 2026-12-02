"use client";

import { useEffect, useState, useCallback } from "react";
import PageTitle from "@/components/PageTitle";
import { useParams } from "next/navigation";
import Link from "next/link";
import FightRow from "@/components/FightRow";
import SectionRule from "@/components/SectionRule";
import CountdownTimer from "@/components/CountdownTimer";
import { eventDayState, formatEventDate } from "@/lib/dates";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";

interface FightData {
  id: number;
  fighter_a_name: string;
  fighter_a_wins: number;
  fighter_a_losses: number;
  fighter_a_draws: number;
  fighter_a_probability: number | null;
  fighter_a_photo: string | null;
  fighter_b_name: string;
  fighter_b_wins: number;
  fighter_b_losses: number;
  fighter_b_draws: number;
  fighter_b_probability: number | null;
  fighter_b_photo: string | null;
  weight_class: string;
  card_position: string;
  bout_order?: number;
  fighter_a_id?: number;
  fighter_b_id?: number;
  winner_id?: number | null;
  result_method?: string | null;
  result_round?: number | null;
  result_time?: string | null;
  result_detail?: string | null;
  ai_pick_id?: number | null;
  fighter_a_edge?: number | null;
  fighter_b_edge?: number | null;
}

interface ResultSummary {
  isPast: boolean;
  aiCorrect: number;
  aiTotal: number;
}

const NO_RESULTS: ResultSummary = { isPast: false, aiCorrect: 0, aiTotal: 0 };

function isResolved(f: FightData): boolean {
  return (
    (f.winner_id ?? null) !== null ||
    f.result_method === "Draw" ||
    f.result_method === "No Contest"
  );
}

/** "SUBMISSION · R3 4:25", plus " · REAR-NAKED CHOKE" with `detail`. */
function resultLabelFor(f: FightData, { detail }: { detail: boolean }): string | null {
  const parts: string[] = [];
  if (f.result_method) parts.push(f.result_method.toUpperCase());
  const roundTime = [
    f.result_round != null ? `R${f.result_round}` : null,
    f.result_time || null,
  ]
    .filter(Boolean)
    .join(" ");
  if (roundTime) parts.push(roundTime);
  if (detail && f.result_detail && f.result_detail.toUpperCase() !== parts[0]) {
    parts.push(f.result_detail.toUpperCase());
  }
  if (parts.length > 0) return parts.join(" · ");
  return isResolved(f) ? "FINAL" : null;
}

/** Best positive model edge on an upcoming fight, for FightRow's EDGE chip. */
function edgePropsFor(f: FightData, resultsMode: boolean) {
  if (resultsMode) return {};
  const a = f.fighter_a_edge ?? null;
  const b = f.fighter_b_edge ?? null;
  const best = Math.max(a ?? -Infinity, b ?? -Infinity);
  if (!(best > 0)) return {};
  return { edge: best, edgeSide: (a === best ? "a" : "b") as "a" | "b" };
}

/** Result props for FightRow; empty for a fight shown as upcoming. */
function resultPropsFor(
  f: FightData,
  resultsMode: boolean,
  isPast: boolean,
  { detail }: { detail: boolean }
) {
  if (!resultsMode) return {};
  const winner = f.winner_id ?? null;
  if (!isResolved(f)) {
    return isPast ? { resultLabel: "NO RESULT YET" } : {};
  }
  const winnerSide: "a" | "b" | null =
    winner === null ? null : winner === f.fighter_a_id ? "a" : winner === f.fighter_b_id ? "b" : null;
  const aiPick = f.ai_pick_id ?? null;
  return {
    winnerSide,
    resultLabel: resultLabelFor(f, { detail }),
    aiCorrect: winner !== null && aiPick !== null ? aiPick === winner : null,
  };
}

function aiTallyOf(card: FightData[]): { correct: number; total: number } {
  let correct = 0;
  let total = 0;
  for (const f of card) {
    const winner = f.winner_id ?? null;
    const pick = f.ai_pick_id ?? null;
    if (winner === null || pick === null) continue;
    total += 1;
    if (pick === winner) correct += 1;
  }
  return { correct, total };
}

function tallyText({ correct, total }: { correct: number; total: number }): string {
  return total === 0 ? "AI N/A" : `AI ${correct}/${total}`;
}

interface EventData {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
}

export default function FightCardPage() {
  const params = useParams();
  const eventId = Number(params.eventId);
  const [event, setEvent] = useState<EventData | null>(null);
  const [fights, setFights] = useState<FightData[]>([]);
  const [summary, setSummary] = useState<ResultSummary>(NO_RESULTS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch(`/api/events/${eventId}`);
      if (res.status === 404 || res.status === 400) {
        // Unknown event: render the not-found EmptyState, not a retryable error.
        setEvent(null);
        setFights([]);
        setSummary(NO_RESULTS);
        return;
      }
      if (!res.ok) throw new Error("API error");
      const data = await res.json();
      setEvent(data.event ?? null);
      setFights(data.fights ?? []);
      setSummary({
        isPast: data.isPast === true,
        aiCorrect: Number(data.aiCorrect) || 0,
        aiTotal: Number(data.aiTotal) || 0,
      });
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    // Data fetch on mount and when eventId changes. The synchronous setLoading(true)/setError(...) inside
    // matches the initial state here, so it does not cascade a render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refetch();
  }, [refetch]);

  if (loading) {
    return (
      <div className="space-y-6">
        <PageTitle title="Event" />
        <Skeleton kind="card" count={1} />
        <Skeleton kind="row" count={5} />
      </div>
    );
  }

  if (error) {
    return (
      <>
        <PageTitle title="Event" />
        <ErrorState
          title="Couldn't load event"
          body="The event API returned an error."
          retry={refetch}
        />
      </>
    );
  }

  if (!event) {
    return (
      <>
        <PageTitle title="Event not found" />
        <EmptyState
          label="NO EVENT"
          title="That event isn't in the database"
          body="It may not have been scraped yet, or the ID is wrong."
        />
      </>
    );
  }

  const mainCard = fights.filter((f) => f.card_position === "main");
  const prelims = fights.filter((f) => f.card_position === "prelim");

  function formatRecord(w: number, l: number, d: number) {
    return `${w}-${l}-${d}`;
  }

  function contextFor(card: FightData[], i: number, position: string) {
    if (position !== "main") return undefined;
    if (i === 0) return "MAIN EVENT";
    if (i === 1) return "CO-MAIN";
    return undefined;
  }

  const { isPast } = summary;
  // Results mode: a past event, or an event with at least one result in
  // (fight night). Without results the page renders as the upcoming card.
  const resultsMode = isPast || fights.some(isResolved);
  const resolvedCount = fights.filter(isResolved).length;
  const aiGood = summary.aiCorrect * 2 >= summary.aiTotal;

  function sectionMeta(card: FightData[]): string {
    const count = `${card.length} FIGHTS`;
    return resultsMode ? `${count} · ${tallyText(aiTallyOf(card))}` : count;
  }

  const dateLabel = formatEventDate(event.date, isPast ? { year: true } : undefined);
  const countdownLabel =
    eventDayState(event.date) === "upcoming" ? "COUNTDOWN" : "STATUS";

  return (
    <div>
      <PageTitle title={event.name} />
      <Link
        href={isPast ? "/events" : "/"}
        className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px] hover:text-white transition-colors duration-fast ease-mech"
      >
        ← {isPast ? "PAST EVENTS" : "EVENTS"} / {event.name.toUpperCase()}
      </Link>

      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-6 items-end border-b border-ufc-border pt-3.5 pb-6 mb-7">
        <div>
          <div className="font-mono text-label-sm text-ufc-gold tracking-[2px]">
            {dateLabel} ·{" "}
            {(event.venue || event.location).toUpperCase()}
          </div>
          <h1 className="font-display text-display-lg text-white mt-1.5">
            {event.name}
          </h1>
          {resultsMode && (
            <Link
              href={`/critics?event=${event.id}`}
              className="inline-block mt-3 font-mono text-label-md text-ufc-red tracking-[2px] hover:text-white transition-colors duration-fast ease-mech"
            >
              VIEW CRITICS →
            </Link>
          )}
        </div>
        {resultsMode ? (
          <div className="sm:text-right">
            <div className="font-mono text-label-sm text-ufc-gray-2">
              RESULTS · {resolvedCount}/{fights.length} DECIDED
            </div>
            <div className="mt-1 font-display text-[36px] leading-[0.9] tracking-tighter text-white">
              {summary.aiTotal === 0 ? (
                <span className="text-ufc-gray-1">AI N/A</span>
              ) : (
                <>
                  AI{" "}
                  <span className={aiGood ? "text-ufc-teal" : "text-ufc-red"}>
                    {summary.aiCorrect}
                  </span>
                  <span className="text-ufc-gray-2">/{summary.aiTotal}</span>
                  <span className="sr-only"> picks correct</span>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="sm:text-right">
            <div className="font-mono text-label-sm text-ufc-gray-2">{countdownLabel}</div>
            <div className="mt-1">
              <CountdownTimer targetDate={event.date} />
            </div>
          </div>
        )}
      </div>

      {fights.length === 0 && (
        <EmptyState
          label="NO FIGHTS"
          title="The card hasn't dropped"
          body="No bouts are listed for this event yet. Check back after the next scrape."
        />
      )}

      {mainCard.length > 0 && (
        <>
          <SectionRule
            title="MAIN CARD"
            color="red"
            meta={sectionMeta(mainCard)}
          />
          {mainCard.map((f, i) => (
            <FightRow
              key={f.id}
              id={f.id}
              eventId={eventId}
              contextLabel={contextFor(mainCard, i, "main")}
              fighterAName={f.fighter_a_name}
              fighterARecord={formatRecord(
                f.fighter_a_wins,
                f.fighter_a_losses,
                f.fighter_a_draws
              )}
              fighterAProbability={f.fighter_a_probability}
              fighterAPhoto={f.fighter_a_photo}
              fighterBName={f.fighter_b_name}
              fighterBRecord={formatRecord(
                f.fighter_b_wins,
                f.fighter_b_losses,
                f.fighter_b_draws
              )}
              fighterBProbability={f.fighter_b_probability}
              fighterBPhoto={f.fighter_b_photo}
              weightClass={f.weight_class}
              variant="full"
              {...resultPropsFor(f, resultsMode, isPast, { detail: true })}
              {...edgePropsFor(f, resultsMode)}
            />
          ))}
        </>
      )}

      {prelims.length > 0 && (
        <>
          <SectionRule
            title="PRELIMS"
            color="gray"
            meta={sectionMeta(prelims)}
          />
          {prelims.map((f, i) => (
            <FightRow
              key={f.id}
              id={f.id}
              eventId={eventId}
              index={mainCard.length + i + 1}
              fighterAName={f.fighter_a_name}
              fighterARecord={formatRecord(
                f.fighter_a_wins,
                f.fighter_a_losses,
                f.fighter_a_draws
              )}
              fighterAProbability={f.fighter_a_probability}
              fighterBName={f.fighter_b_name}
              fighterBRecord={formatRecord(
                f.fighter_b_wins,
                f.fighter_b_losses,
                f.fighter_b_draws
              )}
              fighterBProbability={f.fighter_b_probability}
              weightClass={f.weight_class}
              variant="compact"
              {...resultPropsFor(f, resultsMode, isPast, { detail: false })}
              {...edgePropsFor(f, resultsMode)}
            />
          ))}
        </>
      )}
    </div>
  );
}
