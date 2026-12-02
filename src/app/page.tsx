"use client";

import { useEffect, useState } from "react";
import EventHero from "@/components/EventHero";
import EventRow from "@/components/EventRow";
import PredictionAccuracy from "@/components/PredictionAccuracy";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";

interface EventData {
  id: number;
  name: string;
  date: string;
  venue: string;
  location: string;
  main_event: string | null;
  fight_count: number;
  fighter_a_name?: string | null;
  fighter_b_name?: string | null;
  fighter_a_photo?: string | null;
  fighter_b_photo?: string | null;
  ai_pick_count?: number;
  recommended_bet_count?: number;
}

interface RefreshProgress {
  step: number;
  total: number;
  name: string;
  completedSteps: string[];
  status: "idle" | "running" | "done" | "error";
  message: string | null;
}

const STEP_NAMES = [
  "Scraping events",
  "Scraping fighter stats",
  "Fetching social posts",
  "Generating AI analysis",
];

export default function EventsPage() {
  const [events, setEvents] = useState<EventData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<RefreshProgress>({
    step: 0,
    total: 4,
    name: "",
    completedSteps: [],
    status: "idle",
    message: null,
  });

  // `silent` reloads (after Refresh data) keep the current list on screen
  // instead of swapping it for skeletons, and keep it if the reload fails.
  async function loadEvents({ silent = false }: { silent?: boolean } = {}) {
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await fetch("/api/events");
      if (!res.ok) {
        throw new Error(`API returned ${res.status}`);
      }
      const text = await res.text();
      setEvents(text ? JSON.parse(text) : []);
      setError(null);
    } catch (err) {
      console.error("loadEvents failed:", err);
      if (!silent) setError("fetch-failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleRefresh() {
    setProgress({
      step: 0,
      total: 4,
      name: "Starting...",
      completedSteps: [],
      status: "running",
      message: null,
    });

    try {
      const res = await fetch("/api/refresh", { method: "POST" });
      const reader = res.body?.getReader();
      if (!reader) return;

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const dataLine = line.replace(/^data: /, "");
          if (!dataLine) continue;

          try {
            const data = JSON.parse(dataLine);

            if (data.type === "progress") {
              setProgress((prev) => ({
                ...prev,
                step: data.step,
                name: data.name,
              }));
            } else if (data.type === "step_complete") {
              const errorTail = data.error
                ? ` — ${String(data.error).split("\n").slice(-3).join(" | ")}`
                : "";
              setProgress((prev) => ({
                ...prev,
                completedSteps: [
                  ...prev.completedSteps,
                  `${data.name}: ${data.status === "success" ? "done" : "failed"}${errorTail}`,
                ],
              }));
            } else if (data.type === "done") {
              const msg =
                data.status === "complete"
                  ? "All data updated successfully!"
                  : `Partial update. Some steps failed.`;
              setProgress((prev) => ({
                ...prev,
                step: prev.total,
                name: "",
                status: "done",
                message: msg,
              }));
              await loadEvents({ silent: events.length > 0 });
              setTimeout(
                () =>
                  setProgress((prev) => ({
                    ...prev,
                    status: "idle",
                    message: null,
                    completedSteps: [],
                  })),
                4000
              );
            }
          } catch {
            // skip malformed lines
          }
        }
      }
    } catch {
      setProgress((prev) => ({
        ...prev,
        status: "error",
        message: "Refresh failed. Check console for errors.",
      }));
      setTimeout(
        () =>
          setProgress((prev) => ({
            ...prev,
            status: "idle",
            message: null,
            completedSteps: [],
          })),
        5000
      );
    }
  }

  useEffect(() => {
    // Data fetch on mount. The synchronous setLoading(true)/setError(...) inside
    // matches the initial state here, so it does not cascade a render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadEvents();
  }, []);

  const isRunning = progress.status === "running";
  const progressPercent = isRunning
    ? (progress.completedSteps.length / progress.total) * 100
    : progress.status === "done"
      ? 100
      : 0;

  const [nextEvent, ...restEvents] = events;

  return (
    <div>
      {/* Page header */}
      <div className="flex justify-between items-end border-b border-ufc-border pb-3 mb-6">
        <div>
          <div className="font-mono text-label-sm text-ufc-gray-2 mt-0">
            [ INDEX ]
          </div>
          <h1 className="font-display text-display-xl text-white mt-1">
            UPCOMING EVENTS
          </h1>
        </div>
        <button
          onClick={handleRefresh}
          disabled={isRunning}
          className="bg-ufc-red text-white px-4 py-3 font-mono text-label-sm font-bold disabled:opacity-50 hover:bg-red-700 transition-colors duration-fast ease-mech"
        >
          {isRunning ? "REFRESHING..." : "REFRESH DATA →"}
        </button>
      </div>

      {/* Refresh progress panel */}
      {(isRunning ||
        progress.status === "done" ||
        progress.status === "error") && (
        <div className="border border-ufc-border bg-ufc-dark p-4 mb-6">
          <div className="w-full bg-ufc-darker h-2 mb-3 overflow-hidden">
            <div
              className={`h-full transition-all duration-rare ease-out-mech ${
                progress.status === "error"
                  ? "bg-ufc-red"
                  : progress.status === "done"
                    ? "bg-ufc-teal"
                    : "bg-ufc-gold"
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="space-y-1">
            {STEP_NAMES.map((name, i) => {
              const stepEntry = progress.completedSteps.find((s) =>
                s.startsWith(name)
              );
              const completed = !!stepEntry;
              const failed = !!stepEntry && stepEntry.includes("failed");
              const errorTail =
                failed && stepEntry?.includes(" — ")
                  ? stepEntry.slice(stepEntry.indexOf(" — ") + 3)
                  : null;
              const isCurrent =
                isRunning && progress.step === i + 1 && !completed;
              return (
                <div key={name} className="font-mono text-label-sm">
                  <div className="flex items-center gap-2">
                    {completed ? (
                      <span
                        className={failed ? "text-ufc-red" : "text-ufc-teal"}
                      >
                        {failed ? "✗" : "✓"}
                      </span>
                    ) : isCurrent ? (
                      <span className="text-ufc-gold animate-pulse">●</span>
                    ) : (
                      <span className="text-ufc-gray-2">○</span>
                    )}
                    <span
                      className={
                        completed
                          ? failed
                            ? "text-ufc-red"
                            : "text-ufc-gray-1"
                          : isCurrent
                            ? "text-white"
                            : "text-ufc-gray-2"
                      }
                    >
                      {name.toUpperCase()}
                    </span>
                  </div>
                  {errorTail && (
                    <div className="font-mono text-ufc-red/80 ml-4 mt-0.5 text-label-sm break-all">
                      {errorTail}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {progress.message && (
            <p
              className={`font-mono text-label-sm mt-3 ${
                progress.status === "error" ? "text-ufc-red" : "text-ufc-teal"
              }`}
            >
              {progress.message.toUpperCase()}
            </p>
          )}
        </div>
      )}

      {loading ? (
        <Skeleton kind="card" count={3} />
      ) : error ? (
        <ErrorState
          title="Couldn't load events"
          body="The events API returned an error. Check the dev server log."
          retry={() => loadEvents()}
        />
      ) : events.length === 0 ? (
        <EmptyState
          label="NO EVENTS"
          title="The card hasn't dropped"
          body="Pull the latest scrape from the Refresh button to populate."
        />
      ) : (
        <>
          <PredictionAccuracy />
          {nextEvent && <EventHero {...nextEvent} />}
          {restEvents.map((event, i) => (
            <EventRow key={event.id} index={i + 2} {...event} />
          ))}
        </>
      )}
    </div>
  );
}
