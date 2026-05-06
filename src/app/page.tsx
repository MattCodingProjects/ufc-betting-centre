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
  const [refreshStatus, setRefreshStatus] = useState<string | null>(null);

  async function loadEvents() {
    const res = await fetch("/api/events");
    const data = await res.json();
    setEvents(data);
  }

  async function handleRefresh() {
    setRefreshing(true);
    setRefreshStatus("Running scrapers...");
    try {
      const res = await fetch("/api/refresh", { method: "POST" });
      const data = await res.json();
      if (data.status === "complete") {
        setRefreshStatus("All data updated successfully!");
      } else {
        const errors = data.results
          .filter((r: any) => r.status === "error")
          .map((r: any) => r.step)
          .join(", ");
        setRefreshStatus(`Partial update. Failed: ${errors}`);
      }
      await loadEvents();
    } catch {
      setRefreshStatus("Refresh failed. Check console for errors.");
    } finally {
      setRefreshing(false);
      setTimeout(() => setRefreshStatus(null), 5000);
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
      {refreshStatus && (
        <p className={`text-sm mt-2 ${refreshStatus.includes("failed") || refreshStatus.includes("Failed") ? "text-ufc-red" : "text-ufc-teal"}`}>
          {refreshStatus}
        </p>
      )}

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
