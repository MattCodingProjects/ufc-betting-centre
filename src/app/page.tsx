"use client";

import { useEffect, useRef, useState } from "react";
import PageTitle from "@/components/PageTitle";
import Link from "next/link";
import EventHero from "@/components/EventHero";
import EventRow from "@/components/EventRow";
import PredictionAccuracy from "@/components/PredictionAccuracy";
import ValueBoard, { type ValueBoardState } from "@/components/ValueBoard";
import FreshnessStrip, { REFRESHED_EVENT } from "@/components/FreshnessStrip";
import { skipLabel } from "@/lib/freshness";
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
  /** Run status the script recorded (scraper_runs.status); error: non-zero exit. */
  status: "success" | "partial" | "skipped" | "error";
  errorTail: string | null;
  /** "NO API KEY" etc. for skipped steps. */
  skipLabel: string | null;
}

interface RefreshProgress {
  steps: RefreshStep[];
  currentKey: string | null;
  results: Record<string, StepResult>;
  status: "idle" | "running" | "done" | "error";
  message: string | null;
  /** Colour of the closing message: done with skipped or partial steps is gold. */
  tone: "ok" | "warn" | "error";
  /**
   * A clean run's panel collapses after a few seconds; the status region
   * keeps its text until the next refresh. Failed and partial runs stay open.
   */
  collapsed: boolean;
}

/** Rows on the home value board (the /api/value limit). */
const VALUE_ROWS = 5;

const IDLE_PROGRESS: RefreshProgress = {
  steps: [],
  currentKey: null,
  results: {},
  status: "idle",
  message: null,
  tone: "ok",
  collapsed: false,
};

/** step_complete -> StepResult. Older servers send only status. */
function stepResultOf(data: {
  status?: unknown;
  run_status?: unknown;
  skip_reason?: unknown;
  error?: unknown;
}): StepResult {
  if (data.status !== "success") {
    return { status: "error", errorTail: errorTailOf(data.error), skipLabel: null };
  }
  if (data.run_status === "skipped") {
    return {
      status: "skipped",
      errorTail: null,
      skipLabel: skipLabel(typeof data.skip_reason === "string" ? data.skip_reason : null),
    };
  }
  return {
    status: data.run_status === "partial" ? "partial" : "success",
    errorTail: null,
    skipLabel: null,
  };
}

/** Closing message and tone from the final step results. */
function doneMessage(
  steps: RefreshStep[],
  results: Record<string, StepResult>
): { message: string; tone: RefreshProgress["tone"] } {
  const all = Object.values(results);
  const ran = all.filter((r) => r.status !== "skipped");
  if (ran.length > 0 && ran.every((r) => r.status === "error")) {
    return { message: "Update failed. Every step failed.", tone: "error" };
  }
  if (all.some((r) => r.status === "error")) {
    return { message: "Partial update. Some steps failed.", tone: "warn" };
  }
  if (all.some((r) => r.status === "partial")) {
    return { message: "Partial update. Some items failed.", tone: "warn" };
  }
  const skipped = steps.filter((st) => results[st.key]?.status === "skipped");
  if (skipped.length > 0) {
    const names = skipped
      .map((st) => {
        const label = results[st.key].skipLabel;
        return label ? `${st.name} (${label})` : st.name;
      })
      .join(", ");
    return { message: `Data updated. Skipped: ${names}.`, tone: "warn" };
  }
  return { message: "All data updated successfully!", tone: "ok" };
}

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

  const [value, setValue] = useState<ValueBoardState>({ kind: "loading" });

  // `silent` reloads keep the current board (or its error) until new data arrives.
  async function loadValue({ silent = false }: { silent?: boolean } = {}) {
    if (!silent) setValue({ kind: "loading" });
    try {
      const res = await fetch(`/api/value?limit=${VALUE_ROWS}`);
      if (!res.ok) throw new Error(`API returned ${res.status}`);
      setValue({ kind: "ready", data: await res.json() });
    } catch (err) {
      console.error("loadValue failed:", err);
      if (!silent) setValue({ kind: "error" });
    }
  }

  // The pending "back to idle" timer after a run ends. Only one may be armed,
  // and a new run cancels it, so a stale reset never wipes a live run.
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function cancelProgressReset() {
    if (resetTimer.current !== null) {
      clearTimeout(resetTimer.current);
      resetTimer.current = null;
    }
  }

  function collapseProgressLater(ms: number) {
    cancelProgressReset();
    resetTimer.current = setTimeout(() => {
      resetTimer.current = null;
      setProgress((prev) => ({ ...prev, collapsed: true }));
    }, ms);
  }

  useEffect(() => cancelProgressReset, []);

  function failRefresh(message: string) {
    setProgress((prev) => ({
      ...prev,
      currentKey: null,
      status: "error",
      message,
      tone: "error",
    }));
    // Errors stay on screen until the next refresh.
    cancelProgressReset();
  }

  async function handleRefresh() {
    // aria-disabled (not disabled) while running, so focus stays on the button.
    if (progress.status === "running") return;
    cancelProgressReset();
    setProgress({ ...IDLE_PROGRESS, status: "running" });

    try {
      await runRefresh();
    } finally {
      // Navbar and FreshnessStrip reload /api/status on this event.
      window.dispatchEvent(new Event(REFRESHED_EVENT));
    }
  }

  async function runRefresh() {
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
      // Local mirror of the plan and results, for the closing outcome.
      let steps: RefreshStep[] = [];
      let results: Record<string, StepResult> = {};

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
            const planned: RefreshStep[] = data.steps.map(
              (s: { key: unknown; name: unknown }) => ({
                key: String(s.key),
                name: String(s.name),
              })
            );
            steps = planned;
            setProgress((prev) => ({ ...prev, steps: planned }));
          } else if (data.type === "progress") {
            setProgress((prev) => ({ ...prev, currentKey: String(data.key) }));
          } else if (data.type === "step_complete") {
            const result = stepResultOf(data);
            results = { ...results, [String(data.key)]: result };
            setProgress((prev) => ({
              ...prev,
              results: { ...prev.results, [String(data.key)]: result },
            }));
          } else if (data.type === "done") {
            finished = true;
            const outcome = doneMessage(steps, results);
            setProgress((prev) => ({
              ...prev,
              currentKey: null,
              status: "done",
              ...outcome,
            }));
            await Promise.all([
              loadEvents({ silent: events.length > 0 }),
              loadValue({ silent: true }),
            ]);
            // Only a clean run collapses; failures and partial runs stay open.
            if (outcome.tone === "ok") collapseProgressLater(4000);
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
    loadValue();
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

  const showPanel =
    !progress.collapsed &&
    (isRunning || progress.status === "done" || progress.status === "error");

  const [nextEvent, ...restEvents] = events;

  return (
    <div>
      <PageTitle title="Upcoming events" />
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
          type="button"
          onClick={handleRefresh}
          aria-disabled={isRunning}
          className="bg-ufc-red-deep text-white px-4 py-3 font-mono text-label-sm font-bold aria-disabled:opacity-50 aria-disabled:cursor-wait hover:bg-red-800 aria-disabled:hover:bg-ufc-red-deep transition-colors duration-fast ease-mech"
        >
          {isRunning ? "REFRESHING..." : "REFRESH DATA →"}
        </button>
      </div>

      <FreshnessStrip className="-mt-3 mb-6" />

      {/* Refresh progress panel. The wrapper and its status line are always
          mounted, so each change is announced and the last outcome stays
          readable (visually hidden) after a clean run's panel collapses. */}
      <div className={showPanel ? "border border-ufc-border bg-ufc-dark p-4 mb-6" : undefined}>
        {showPanel && (
          <>
            <div
              role="progressbar"
              aria-label="Refresh progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progressPercent)}
              aria-valuetext={
                totalSteps > 0 ? `${completedCount} of ${totalSteps} steps` : "Starting"
              }
              className="w-full bg-ufc-darker h-2 mb-3 overflow-hidden"
            >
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
              <div aria-hidden="true" className="font-mono text-label-sm text-ufc-gray-2 mb-2">
                {completedCount} / {totalSteps} STEPS
              </div>
            )}
            <div className="space-y-1">
              {progress.steps.map((st) => {
                const result = progress.results[st.key];
                const completed = !!result;
                const failed = result?.status === "error";
                const skipped = result?.status === "skipped";
                const partial = result?.status === "partial";
                const errorTail = failed ? result.errorTail : null;
                const isCurrent =
                  isRunning && progress.currentKey === st.key && !completed;
                return (
                  <div
                    key={st.key}
                    data-refresh-step={st.key}
                    data-step-status={result?.status}
                    className="font-mono text-label-sm"
                  >
                    <div className="flex flex-wrap items-center gap-x-2">
                      {skipped ? (
                        <span className="text-ufc-gold">-</span>
                      ) : completed ? (
                        <span
                          className={
                            failed
                              ? "text-ufc-red"
                              : partial
                                ? "text-ufc-gold"
                                : "text-ufc-teal"
                          }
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
                      {skipped && (
                        <span className="text-ufc-gold" data-step-badge>
                          SKIPPED{result.skipLabel ? ` · ${result.skipLabel}` : ""}
                        </span>
                      )}
                      {partial && (
                        <span className="text-ufc-gold" data-step-badge>
                          PARTIAL
                        </span>
                      )}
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
          </>
        )}
        <p
          role="status"
          className={
            showPanel && progress.message
              ? `font-mono text-label-sm uppercase mt-3 ${
                  progress.tone === "error"
                    ? "text-ufc-red"
                    : progress.tone === "warn"
                      ? "text-ufc-gold"
                      : "text-ufc-teal"
                }`
              : "sr-only"
          }
        >
          {isRunning ? "Refreshing data." : progress.message}
          {totalSteps > 0 && (
            <span className="sr-only">
              {" "}
              {completedCount} / {totalSteps} steps.
            </span>
          )}
        </p>
      </div>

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
          {nextEvent && (
            <EventHero
              {...nextEvent}
              value_spot_count={
                value.kind === "ready"
                  ? (value.data.eventCounts[String(nextEvent.id)] ?? 0)
                  : null
              }
            />
          )}
          <ValueBoard
            state={value}
            onRetry={() => loadValue()}
            rows={VALUE_ROWS}
          />
          {restEvents.map((event, i) => (
            <EventRow key={event.id} index={i + 2} {...event} />
          ))}
        </>
      )}

      {!loading && (
        <div className="mt-6 pt-4 border-t border-ufc-border flex justify-end">
          <Link
            href="/events"
            className="font-mono text-label-md text-ufc-red hover:text-white transition-colors duration-fast ease-mech"
          >
            PAST EVENTS →
          </Link>
        </div>
      )}
    </div>
  );
}
