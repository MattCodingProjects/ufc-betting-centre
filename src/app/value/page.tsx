"use client";

import { Suspense, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import PageTitle from "@/components/PageTitle";
import SectionRule from "@/components/SectionRule";
import { ValueRow } from "@/components/ValueBoard";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { useBankroll } from "@/lib/useBankroll";
import { VALUE_EDGE_POINTS, isValueSpot } from "@/lib/odds";
import type { ValueResponse, ValueSpot } from "@/app/api/value/route";

/** Every spot /api/value can return (its maximum limit). */
const LIMIT = 500;

type Kind = "all" | "moneyline" | "other";
type Sort = "ev" | "edge";
type MinEdge = "any" | "value";

interface Filters {
  event: number | null;
  kind: Kind;
  sort: Sort;
  min: MinEdge;
}

const KIND_LABELS: Record<Kind, string> = { all: "All", moneyline: "Moneyline", other: "Other bets" };
const SORT_LABELS: Record<Sort, string> = { ev: "EV per $100", edge: "Edge" };
const MIN_LABELS: Record<MinEdge, string> = {
  any: "Any positive EV",
  value: `Value spots (+${VALUE_EDGE_POINTS} pts or more)`,
};

const SELECT_LABEL = "block font-mono text-label-sm text-ufc-gray-2 uppercase mb-1";
const SELECT =
  "w-full bg-ufc-darker border border-ufc-gray-1 text-white font-mono text-label-md uppercase px-3 py-2 focus:border-ufc-gold";

function filtersFrom(params: URLSearchParams): Filters {
  const event = Number(params.get("event"));
  const kind = params.get("kind");
  const sort = params.get("sort");
  return {
    event: Number.isSafeInteger(event) && event > 0 ? event : null,
    kind: kind === "moneyline" || kind === "other" ? kind : "all",
    sort: sort === "edge" ? "edge" : "ev",
    min: params.get("min") === "2" ? "value" : "any",
  };
}

function queryOf(f: Filters): string {
  const q = new URLSearchParams();
  if (f.event !== null) q.set("event", String(f.event));
  if (f.kind !== "all") q.set("kind", f.kind);
  if (f.sort !== "ev") q.set("sort", f.sort);
  if (f.min === "value") q.set("min", "2");
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** A moneyline spot: a side, or a recommended "X to win" priced as X's moneyline. */
function isMoneyline(s: ValueSpot): boolean {
  return s.kind === "moneyline" || s.betType === "moneyline" || s.selection.startsWith("ml:");
}

type LoadState = { kind: "loading" } | { kind: "error" } | { kind: "ready"; data: ValueResponse };

export default function ValuePage() {
  return (
    <div>
      <PageTitle title="Value spots" />
      <div className="font-mono text-label-sm text-ufc-gray-2">MODEL vs MARKET</div>
      <h1 className="font-display text-display-lg text-white mt-1">VALUE SPOTS</h1>
      <p className="font-body text-body-sm text-ufc-gray-1 mt-2 max-w-3xl">
        Every positive-EV spot on the upcoming cards: AI moneyline sides against the latest price (de-vigged only when
        both sides come from one book within an hour) and Claude&apos;s priced recommended bets against their price with
        vig. A value spot also has an edge of +{VALUE_EDGE_POINTS} points or more (edges shown in whole points).
      </p>
      <Suspense fallback={<Skeleton kind="card" count={4} />}>
        <ValueList />
      </Suspense>
    </div>
  );
}

function ValueList() {
  const params = useSearchParams();
  const filters = useMemo(() => filtersFrom(new URLSearchParams(params.toString())), [params]);
  const { settings } = useBankroll();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const formId = useId();

  async function load() {
    setState({ kind: "loading" });
    try {
      const res = await fetch(`/api/value?limit=${LIMIT}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`value ${res.status}`);
      setState({ kind: "ready", data: (await res.json()) as ValueResponse });
    } catch (err) {
      console.error("load value failed:", err);
      setState({ kind: "error" });
    }
  }

  useEffect(() => {
    // Data fetch on mount; the synchronous loading state matches the initial one.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);

  function update(patch: Partial<Filters>) {
    const next = { ...filters, ...patch };
    // useSearchParams follows history.replaceState, so the list re-renders from the URL.
    window.history.replaceState(null, "", `/value${queryOf(next)}`);
  }

  const spots = useMemo(() => (state.kind === "ready" ? state.data.spots : []), [state]);

  // Events with spots, in the API's order (soonest card first).
  const events = useMemo(() => {
    const seen = new Map<number, string>();
    for (const s of [...spots].sort((a, b) => (a.eventDate ?? "").localeCompare(b.eventDate ?? "") || a.eventId - b.eventId)) {
      if (!seen.has(s.eventId)) seen.set(s.eventId, s.eventName);
    }
    return [...seen.entries()].map(([id, name]) => ({ id, name }));
  }, [spots]);

  const shown = useMemo(() => {
    const list = spots.filter(
      (s) =>
        (filters.event === null || s.eventId === filters.event) &&
        (filters.kind === "all" || (filters.kind === "moneyline") === isMoneyline(s)) &&
        (filters.min === "any" || isValueSpot(s.edge, s.ev))
    );
    const bySelection = (x: ValueSpot, y: ValueSpot) =>
      x.fightId - y.fightId || (x.selection < y.selection ? -1 : x.selection > y.selection ? 1 : 0);
    return list.sort((x, y) =>
      filters.sort === "edge" ? y.edge - x.edge || y.ev - x.ev || bySelection(x, y) : y.ev - x.ev || y.edge - x.edge || bySelection(x, y)
    );
  }, [spots, filters]);

  const eventMissing = filters.event !== null && state.kind === "ready" && !events.some((e) => e.id === filters.event);
  const summary =
    state.kind === "ready"
      ? `${shown.length} OF ${state.data.total} SPOTS · BY ${SORT_LABELS[filters.sort].toUpperCase()}`
      : "";

  return (
    <>
      <form
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-6"
        onSubmit={(e) => e.preventDefault()}
        aria-label="Filter value spots"
      >
        <div className="min-w-0">
          <label htmlFor={`${formId}-event`} className={SELECT_LABEL}>
            Event
          </label>
          <select
            id={`${formId}-event`}
            value={filters.event ?? ""}
            onChange={(e) => update({ event: e.target.value ? Number(e.target.value) : null })}
            className={SELECT}
          >
            <option value="">All events</option>
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
            {eventMissing && <option value={filters.event!}>Event {filters.event} (no spots)</option>}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor={`${formId}-kind`} className={SELECT_LABEL}>
            Kind
          </label>
          <select
            id={`${formId}-kind`}
            value={filters.kind}
            onChange={(e) => update({ kind: e.target.value as Kind })}
            className={SELECT}
          >
            {(Object.keys(KIND_LABELS) as Kind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor={`${formId}-min`} className={SELECT_LABEL}>
            Show
          </label>
          <select
            id={`${formId}-min`}
            value={filters.min}
            onChange={(e) => update({ min: e.target.value as MinEdge })}
            className={SELECT}
          >
            {(Object.keys(MIN_LABELS) as MinEdge[]).map((m) => (
              <option key={m} value={m}>
                {MIN_LABELS[m]}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor={`${formId}-sort`} className={SELECT_LABEL}>
            Sort by
          </label>
          <select
            id={`${formId}-sort`}
            value={filters.sort}
            onChange={(e) => update({ sort: e.target.value as Sort })}
            className={SELECT}
          >
            {(Object.keys(SORT_LABELS) as Sort[]).map((k) => (
              <option key={k} value={k}>
                {SORT_LABELS[k]}, best first
              </option>
            ))}
          </select>
        </div>
      </form>

      <SectionRule title="SPOTS" color="gold" meta={summary || undefined} />
      {/* Announces the count after a filter change. */}
      <p role="status" className="sr-only">
        {state.kind === "ready" ? `${shown.length} spots shown` : ""}
      </p>

      {state.kind === "loading" && <Skeleton kind="card" count={4} />}
      {state.kind === "error" && (
        <ErrorState title="Couldn't load value" body="The value API returned an error." retry={() => load()} />
      )}
      {state.kind === "ready" &&
        (shown.length === 0 ? (
          <EmptyState
            label="NO VALUE"
            title={spots.length === 0 ? "No priced value right now" : "No spots match"}
            body={
              spots.length === 0
                ? "No upcoming moneyline or recommended bet has a price the model beats. Add prices on a fight page."
                : "Try another event or kind, or show any positive EV."
            }
            cta={
              spots.length > 0 ? (
                <button
                  type="button"
                  onClick={() => update({ event: null, kind: "all", min: "any" })}
                  className="font-mono text-label-md uppercase border border-white text-white px-4 py-2 transition-colors duration-fast ease-mech hover:bg-white hover:text-ufc-black"
                >
                  Clear filters
                </button>
              ) : undefined
            }
          />
        ) : (
          <ol className="flex flex-col gap-2" data-testid="value-list">
            {shown.map((spot, i) => (
              <ValueRow key={`${spot.fightId}|${spot.selection}`} spot={spot} rank={i + 1} settings={settings} />
            ))}
          </ol>
        ))}

      <p className="font-mono text-label-sm text-ufc-gold mt-3">
        MODEL PROBABILITIES ARE UNCALIBRATED.{" "}
        <Link href="/accuracy" className="underline underline-offset-2 hover:text-white">
          SEE ACCURACY
        </Link>
        . STAKES USE YOUR BANKROLL SETTINGS. NOT FINANCIAL ADVICE.
      </p>
    </>
  );
}
