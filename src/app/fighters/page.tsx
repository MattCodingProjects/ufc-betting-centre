"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import FighterPhoto from "@/components/FighterPhoto";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";

interface FighterCard {
  id: number;
  name: string;
  photo_url: string | null;
  record: string;
}

interface FightCard {
  bout_order: number;
  weight_class: string | null;
  fighter_a: FighterCard;
  fighter_b: FighterCard;
}

interface EventGroup {
  id: number;
  name: string;
  date: string;
  venue: string | null;
  location: string | null;
  fights: FightCard[];
}

function formatDate(d: string) {
  return new Date(d)
    .toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    })
    .toUpperCase();
}

function FighterTile({ f }: { f: FighterCard }) {
  return (
    <Link
      href={`/fighters/${f.id}`}
      className="fighter-tile group relative flex flex-col border border-ufc-border-soft bg-ufc-dark hover:border-ufc-red hover:z-10 hover:scale-[1.06] hover:shadow-[0_12px_30px_rgba(0,0,0,0.6)] transition-all duration-fast ease-out-mech"
    >
      <div className="aspect-[3/4] overflow-hidden bg-ufc-darker">
        <FighterPhoto src={f.photo_url} alt={f.name} />
      </div>
      <div className="px-3 py-2 border-t border-ufc-border-soft">
        <p className="font-display text-display-sm text-white uppercase group-hover:text-ufc-red transition-colors duration-fast ease-mech line-clamp-2">
          {f.name}
        </p>
        <p className="font-mono text-label-sm text-ufc-gray-2 mt-1">
          {f.record}
        </p>
      </div>
    </Link>
  );
}

export default function FightersIndexPage() {
  const [events, setEvents] = useState<EventGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  function refetch() {
    setError(false);
    setLoading(true);
    load();
  }

  async function load() {
    try {
      const res = await fetch("/api/fighters");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setEvents(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("loadFighters failed:", err);
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const allFighters: FighterCard[] = [];
  if (!loading && !error) {
    const seen = new Set<number>();
    for (const ev of events) {
      for (const fight of ev.fights) {
        for (const f of [fight.fighter_a, fight.fighter_b]) {
          if (!seen.has(f.id)) {
            seen.add(f.id);
            allFighters.push(f);
          }
        }
      }
    }
  }

  return (
    <div>
      <div className="flex justify-between items-end border-b border-ufc-border pb-3 mb-6">
        <div>
          <div className="font-mono text-label-sm text-ufc-gray-2">
            [ ROSTER ]
          </div>
          <h1 className="font-display text-display-lg text-white mt-1">
            FIGHTERS
          </h1>
        </div>
        <div className="font-mono text-label-sm text-ufc-gray-2 text-right">
          ALL FIGHTERS<br />ON UPCOMING CARDS
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 [&>div]:contents">
          <Skeleton kind="tile" count={12} />
        </div>
      ) : error ? (
        <ErrorState
          title="Couldn't load fighters"
          body="The fighters API returned an error."
          retry={refetch}
        />
      ) : allFighters.length === 0 ? (
        <EmptyState
          label="NO FIGHTERS"
          title="No fighters in the database"
          body="Run the fighter scraper to populate."
        />
      ) : (
        events.map((ev) => {
          const fighters: FighterCard[] = [];
          const seen = new Set<number>();
          for (const fight of ev.fights) {
            for (const f of [fight.fighter_a, fight.fighter_b]) {
              if (!seen.has(f.id)) {
                seen.add(f.id);
                fighters.push(f);
              }
            }
          }

          return (
            <section key={ev.id} className="mb-12">
              <div className="section-rule">
                <div className="section-rule-line" />
                <div className="text-center px-2">
                  <div className="font-display text-display-md text-white uppercase leading-none">
                    {ev.name}
                  </div>
                  <div className="font-mono text-label-sm uppercase text-ufc-gray-2 mt-1">
                    {formatDate(ev.date)}
                    {ev.venue ? ` · ${ev.venue}` : ""}
                  </div>
                </div>
                <div className="section-rule-line" />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                {fighters.map((f) => (
                  <FighterTile key={f.id} f={f} />
                ))}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
