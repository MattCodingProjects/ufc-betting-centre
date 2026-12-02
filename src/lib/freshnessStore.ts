import type { StatusResponse } from "@/lib/freshness";

/**
 * One shared GET /api/status poller for every component on the page (the
 * Navbar's LAST SYNC and the home page's FreshnessStrip). Components read it
 * through useSyncExternalStore (useFreshness in FreshnessStrip.tsx); the
 * first subscriber starts one interval and one window listener, the last one
 * to leave stops them. Ages are measured against the server's
 * `generated_at`, so a skewed client clock does not change them.
 */

/** Window event the home page dispatches after a refresh run ends. */
export const REFRESHED_EVENT = "ufc-bc:refreshed";

export const POLL_MS = 60_000;

export interface FreshnessData {
  status: StatusResponse | null;
  error: boolean;
}

const INITIAL: FreshnessData = { status: null, error: false };

let snapshot: FreshnessData = INITIAL;
const listeners = new Set<() => void>();
let interval: ReturnType<typeof setInterval> | null = null;
let pendingStop: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<void> | null = null;

function emit(next: FreshnessData): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

/** Fetches /api/status once; concurrent calls share the request. */
export function loadFreshness(): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch("/api/status", { cache: "no-store" });
      if (!res.ok) throw new Error(`status API returned ${res.status}`);
      emit({ status: (await res.json()) as StatusResponse, error: false });
    } catch {
      // Keep the last good payload on screen; flag the error.
      emit({ status: snapshot.status, error: true });
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

function onRefreshed(): void {
  void loadFreshness();
}

function start(): void {
  void loadFreshness();
  interval = setInterval(onRefreshed, POLL_MS);
  window.addEventListener(REFRESHED_EVENT, onRefreshed);
}

function stop(): void {
  if (interval !== null) clearInterval(interval);
  interval = null;
  window.removeEventListener(REFRESHED_EVENT, onRefreshed);
}

/**
 * useSyncExternalStore subscribe. Stopping is deferred by a tick so a
 * subscriber that leaves and comes straight back (React Strict Mode, a
 * remount on navigation) does not refetch.
 */
export function subscribeFreshness(listener: () => void): () => void {
  listeners.add(listener);
  if (pendingStop !== null) {
    clearTimeout(pendingStop);
    pendingStop = null;
  } else if (interval === null) {
    start();
  }
  return () => {
    if (!listeners.delete(listener) || listeners.size > 0) return;
    pendingStop = setTimeout(() => {
      pendingStop = null;
      if (listeners.size === 0) stop();
    }, 0);
  };
}

export function getFreshnessSnapshot(): FreshnessData {
  return snapshot;
}

/** No status on the server; the client loads it after hydration. */
export function getFreshnessServerSnapshot(): FreshnessData {
  return INITIAL;
}
