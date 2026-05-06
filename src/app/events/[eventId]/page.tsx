"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import FightRow from "@/components/FightRow";

interface FightData {
  id: number;
  fighter_a_name: string;
  fighter_a_wins: number;
  fighter_a_losses: number;
  fighter_a_draws: number;
  fighter_a_probability: number | null;
  fighter_b_name: string;
  fighter_b_wins: number;
  fighter_b_losses: number;
  fighter_b_draws: number;
  fighter_b_probability: number | null;
  weight_class: string;
  card_position: string;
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

  useEffect(() => {
    async function load() {
      const res = await fetch(`/api/events/${eventId}`);
      const data = await res.json();
      setEvent(data.event);
      setFights(data.fights);
    }
    load();
  }, [eventId]);

  if (!event) return <div className="text-gray-500 text-center py-16">Loading...</div>;

  const mainCard = fights.filter((f) => f.card_position === "main");
  const prelims = fights.filter((f) => f.card_position === "prelim");

  function formatRecord(w: number, l: number, d: number) {
    return `${w}-${l}-${d}`;
  }

  return (
    <div>
      <Link href="/" className="text-gray-500 hover:text-white text-sm transition-colors">
        &larr; Back to Events
      </Link>

      <div className="text-center mt-4 mb-8">
        <h1 className="text-ufc-red font-black text-2xl">{event.name}</h1>
        <p className="text-ufc-gold text-sm">
          {new Date(event.date).toLocaleDateString("en-US", {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
          })}{" "}
          &bull; {event.venue || event.location}
        </p>
      </div>

      {mainCard.length > 0 && (
        <>
          <h2 className="label-text text-ufc-red mb-3 border-b border-ufc-border pb-2">
            Main Card
          </h2>
          <div className="space-y-3 mb-8">
            {mainCard.map((f) => (
              <FightRow
                key={f.id}
                id={f.id}
                eventId={eventId}
                fighterAName={f.fighter_a_name}
                fighterARecord={formatRecord(f.fighter_a_wins, f.fighter_a_losses, f.fighter_a_draws)}
                fighterAProbability={f.fighter_a_probability}
                fighterBName={f.fighter_b_name}
                fighterBRecord={formatRecord(f.fighter_b_wins, f.fighter_b_losses, f.fighter_b_draws)}
                fighterBProbability={f.fighter_b_probability}
                weightClass={f.weight_class}
              />
            ))}
          </div>
        </>
      )}

      {prelims.length > 0 && (
        <>
          <h2 className="label-text text-gray-500 mb-3 border-b border-ufc-border pb-2">
            Prelims
          </h2>
          <div className="space-y-3">
            {prelims.map((f) => (
              <FightRow
                key={f.id}
                id={f.id}
                eventId={eventId}
                fighterAName={f.fighter_a_name}
                fighterARecord={formatRecord(f.fighter_a_wins, f.fighter_a_losses, f.fighter_a_draws)}
                fighterAProbability={f.fighter_a_probability}
                fighterBName={f.fighter_b_name}
                fighterBRecord={formatRecord(f.fighter_b_wins, f.fighter_b_losses, f.fighter_b_draws)}
                fighterBProbability={f.fighter_b_probability}
                weightClass={f.weight_class}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
