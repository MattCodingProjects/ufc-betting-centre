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

interface RefreshStep {
  key: string;
  name: string;
}

interface StepResult {
  status: "success" | "error";
  errorTail: string | null;
}

interface RefreshProgress {
  steps: RefreshStep[];
  currentKey: string | null;
  results: Record<string, StepResult>;
  status: "idle" | "running" | "done" | "error";
  message: string | null;
}

const IDLE_PROGRESS: RefreshProgress = {
  steps: [],
  currentKey: null,
  results: {},
  status: "idle",
  message: null,
};

/** Last three lines of a step's error, joined for a one-line display. */
function errorTailOf(error: unknown): string | null {
  if (!error) return null;
  const lines = String(error)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.length ? lines.slice(-3).join(" | ") : null;
}

export default function EventsPage() {
  const [events, setEvents] = useState<EventData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<RefreshProgress>(IDLE_PROGRESS);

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

  function resetProgressLater(ms: number) {
    setTimeout(() => setProgress(IDLE_PROGRESS), ms);
  }

  function failRefresh(message: string) {
    setProgress((prev) => ({
      ...prev,
      currentKey: null,
      status: "error",
      message,
    }));
    resetProgressLater(5000);
  }

  async function handleRefresh() {
    setProgress({ ...IDLE_PROGRESS, status: "running" });

    try {
      const res = await fetch("/api/refresh", { method: "POST" });
      if (res.status === 409) {
        failRefresh("A refresh is already running");
        return;
      }
      if (!res.ok) {
        failRefresh(`Refresh failed (HTTP ${res.status}).`);
        return;
      }
      const reader = res.body?.getReader();
      if (!reader) {
        failRefresh("Refresh failed. No response stream.");
        return;
      }

      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() || "";

        for (const chunk of chunks) {
          const dataLine = chunk.replace(/^data: /, "");
          if (!dataLine) continue;

          let data;
          try {
            data = JSON.parse(dataLine);
          } catch {
            continue; // skip malformed lines
          }

          if (data.type === "plan" && Array.isArray(data.steps)) {
            const steps: RefreshStep[] = data.steps.map(
              (s: { key: unknown; name: unknown }) => ({
                key: String(s.key),
                name: String(s.name),
              })
            );
            setProgress((prev) => ({ ...prev, steps }));
          } else if (data.type === "progress") {
            setProgress((prev) => ({ ...prev, currentKey: String(data.key) }));
          } else if (data.type === "step_complete") {
            const result: StepResult = {
              status: data.status === "success" ? "success" : "error",
              errorTail:
                data.status === "success" ? null : errorTailOf(data.error),
            };
            setProgress((prev) => ({
              ...prev,
              results: { ...prev.results, [String(data.key)]: result },
            }));
          } else if (data.type === "done") {
            finished = true;
            const msg =
              data.status === "complete"
                ? "All data updated successfully!"
                : "Partial update. Some steps failed.";
            setProgress((prev) => ({
              ...prev,
              currentKey: null,
              status: "done",
              message: msg,
            }));
            await loadEvents({ silent: events.length > 0 });
            resetProgressLater(4000);
          }
        }
      }

      if (!finished) {
        failRefresh("Refresh stopped before it finished. Check the server log.");
      }
    } catch {
      failRefresh("Refresh failed. Check console for errors.");
    }
  }

  useEffect(() => {
    // Data fetch on mount. The synchronous setLoading(true)/setError(...) inside
    // matches the initial state here, so it does not cascade a render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadEvents();
  }, []);

  const isRunning = progress.status === "running";
  const totalSteps = progress.steps.length;
  const completedCount = progress.steps.filter(
    (st) => progress.results[st.key]
  ).length;
  const progressPercent =
    progress.status === "done"
      ? 100
      : totalSteps > 0
        ? (completedCount / totalSteps) * 100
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
          <h1 className="font-display text-display-lg text-white mt-1">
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
          {totalSteps > 0 && (
            <div className="font-mono text-label-sm text-ufc-gray-2 mb-2">
              {completedCount} / {totalSteps} STEPS
            </div>
          )}
          <div className="space-y-1">
            {progress.steps.map((st) => {
              const result = progress.results[st.key];
              const completed = !!result;
              const failed = result?.status === "error";
              const errorTail = failed ? result.errorTail : null;
              const isCurrent =
                isRunning && progress.currentKey === st.key && !completed;
              return (
                <div
                  key={st.key}
                  data-refresh-step={st.key}
                  className="font-mono text-label-sm"
                >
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
                      {st.name.toUpperCase()}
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
