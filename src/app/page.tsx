"use client";

import { useEffect, useState } from "react";
import EventCard from "@/components/EventCard";

interface EventData {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  main_event: string | null;
  fight_count: number;
}

export default function EventsPage() {
  const [events, setEvents] = useState<EventData[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  async function loadEvents() {
    const res = await fetch("/api/events");
    const data = await res.json();
    setEvents(data);
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await fetch("/api/refresh", { method: "POST" });
      await loadEvents();
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    loadEvents();
  }, []);

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <h1 className="label-text text-ufc-gold text-base">Upcoming Events</h1>
        <button
          onClick={handleRefresh}
          disabled={refreshing}
          className="bg-ufc-red hover:bg-red-700 text-white font-bold px-4 py-2 rounded text-sm transition-colors disabled:opacity-50"
        >
          {refreshing ? "Refreshing..." : "Refresh Data"}
        </button>
      </div>

      {events.length === 0 ? (
        <div className="text-center text-gray-500 py-16">
          <p className="text-lg">No events loaded yet.</p>
          <p className="text-sm mt-2">Hit &quot;Refresh Data&quot; to scrape the latest UFC events.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {events.map((event, i) => (
            <EventCard key={event.id} {...event} isNext={i === 0} />
          ))}
        </div>
      )}
    </div>
  );
}
