"use client";

import { useEffect, useState, useCallback } from "react";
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
        return;
      }
      if (!res.ok) throw new Error("API error");
      const data = await res.json();
      setEvent(data.event ?? null);
      setFights(data.fights ?? []);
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
        <Skeleton kind="card" count={1} />
        <Skeleton kind="row" count={5} />
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState
        title="Couldn't load event"
        body="The event API returned an error."
        retry={refetch}
      />
    );
  }

  if (!event) {
    return (
      <EmptyState
        label="NO EVENT"
        title="That event isn't in the database"
        body="It may not have been scraped yet, or the ID is wrong."
      />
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

  const dateLabel = formatEventDate(event.date);
  const countdownLabel =
    eventDayState(event.date) === "upcoming" ? "COUNTDOWN" : "STATUS";

  return (
    <div>
      <Link
        href="/"
        className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px] hover:text-white transition-colors duration-fast ease-mech"
      >
        ← EVENTS / {event.name.toUpperCase()}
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
        </div>
        <div className="sm:text-right">
          <div className="font-mono text-label-sm text-ufc-gray-2">{countdownLabel}</div>
          <div className="mt-1">
            <CountdownTimer targetDate={event.date} />
          </div>
        </div>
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
            meta={`${mainCard.length} FIGHTS`}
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
            />
          ))}
        </>
      )}

      {prelims.length > 0 && (
        <>
          <SectionRule
            title="PRELIMS"
            color="gray"
            meta={`${prelims.length} FIGHTS`}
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
            />
          ))}
        </>
      )}
    </div>
  );
}
