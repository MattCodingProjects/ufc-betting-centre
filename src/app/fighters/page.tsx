"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import FighterPhoto from "@/components/FighterPhoto";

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
      className="fighter-tile group relative flex flex-col border border-ufc-border-soft bg-ufc-dark hover:border-ufc-red hover:z-10 hover:scale-[1.06] hover:shadow-[0_12px_30px_rgba(0,0,0,0.6)] transition-all duration-200 ease-out"
    >
      <div className="aspect-[3/4] overflow-hidden bg-ufc-darker">
        <FighterPhoto src={f.photo_url} alt={f.name} />
      </div>
      <div className="px-3 py-2.5 border-t border-ufc-border-soft">
        <p className="font-display text-base text-white tracking-wide leading-tight uppercase group-hover:text-ufc-red transition-colors line-clamp-2">
          {f.name}
        </p>
        <p className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px] mt-1">
          {f.record}
        </p>
      </div>
    </Link>
  );
}

export default function FightersIndexPage() {
  const [events, setEvents] = useState<EventGroup[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch("/api/fighters");
        const data = await res.json();
        setEvents(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error("loadFighters failed:", err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  return (
    <div>
      <div className="flex justify-between items-end border-b border-ufc-border pb-3.5 mb-6">
        <div>
          <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px]">
            [ ROSTER ]
          </div>
          <h1 className="font-display text-5xl text-white leading-[0.95] tracking-wide mt-1">
            FIGHTERS
          </h1>
        </div>
        <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px] text-right">
          ALL FIGHTERS<br />ON UPCOMING CARDS
        </div>
      </div>

      {loading ? (
        <p className="text-center text-ufc-gray-2 py-16 font-mono text-xs tracking-[2px]">
          LOADING...
        </p>
      ) : events.length === 0 ? (
        <p className="text-center text-ufc-gray-2 py-16 font-mono text-xs tracking-[2px]">
          NO UPCOMING EVENTS.
        </p>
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
                  <div className="font-display text-2xl text-white tracking-wide uppercase leading-none">
                    {ev.name}
                  </div>
                  <div className="font-mono text-[10px] text-ufc-gray-2 tracking-[2px] mt-1">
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
