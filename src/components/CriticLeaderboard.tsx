"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";

/** Shape of one row from GET /api/critics/leaderboard. */
export interface LeaderboardRow {
  rank: number;
  kind: "critic" | "ai" | "consensus";
  source_name: string;
  label: string;
  group: string;
  picks: number;
  correct: number;
  wrong: number;
  hit_rate: number;
  wilson: number;
  priced: number;
  units: number | null;
  roi: number | null;
  last_pick: string | null;
  form: string;
}

interface LeaderboardData {
  minPicks: number;
  since: string | null;
  resolvedFights: number;
  rows: LeaderboardRow[];
}

const MIN_PICK_OPTIONS = [1, 3, 5, 10] as const;
const SMALL_SAMPLE = 20;

function pct(x: number): string {
  return `${Math.round(x * 100)}%`;
}

function formatUnits(u: number | null): string {
  if (u === null) return "-";
  const s = u.toFixed(2);
  return u > 0 ? `+${s}` : s;
}

function WilsonBar({ row }: { row: LeaderboardRow }) {
  const special = row.kind !== "critic";
  return (
    <div className="flex items-center gap-2">
      <div
        className="relative hidden sm:block h-2 w-24 lg:w-32 bg-ufc-darker border border-ufc-border-soft"
        aria-hidden="true"
        title={`Wilson lower bound ${pct(row.wilson)}, hit rate ${pct(row.hit_rate)}`}
      >
        <div
          className={`absolute inset-y-0 left-0 ${special ? "bg-ufc-gold" : "bg-ufc-teal"}`}
          style={{ width: `${row.wilson * 100}%` }}
        />
        <div
          className="absolute inset-y-0 w-[2px] bg-white"
          style={{ left: `calc(${row.hit_rate * 100}% - 1px)` }}
        />
      </div>
      <span className="tabular-nums">{pct(row.wilson)}</span>
    </div>
  );
}

function FormDots({ form }: { form: string }) {
  if (!form) return <span className="text-ufc-gray-2">-</span>;
  const words = form.split("").map((c) => (c === "W" ? "win" : "loss"));
  return (
    <div className="flex gap-1" role="img" aria-label={`Last ${form.length}, oldest first: ${words.join(", ")}`}>
      {form.split("").map((c, i) => (
        <span
          key={i}
          className={`block w-2 h-2 ${c === "W" ? "bg-ufc-teal" : "bg-ufc-red"}`}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

/**
 * Critic leaderboard: every critic plus the AI and the critic consensus,
 * ranked by the 95% Wilson lower bound of their hit rate on decided fights.
 * Fetches /api/critics/leaderboard; the MIN PICKS filter refetches, and only
 * the latest request may update the table.
 */
export default function CriticLeaderboard() {
  const [minPicks, setMinPicks] = useState<number>(3);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; data: LeaderboardData } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const token = useRef(0);

  const requestKey = `${minPicks}:${attempt}`;

  useEffect(() => {
    const mine = ++token.current;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && mine === token.current;
    fetch(`/api/critics/leaderboard?minPicks=${minPicks}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as LeaderboardData;
        if (!current()) return;
        setResult({ key: requestKey, data: { ...data, rows: Array.isArray(data?.rows) ? data.rows : [] } });
      })
      .catch(() => {
        if (current()) setFailure(requestKey);
      });
    return () => controller.abort();
  }, [minPicks, requestKey]);

  const data = result?.key === requestKey ? result.data : null;
  const failed = failure === requestKey;
  const minPicksLabelId = useId();

  const criticCount = data ? data.rows.filter((r) => r.kind === "critic").length : 0;
  const status = failed
    ? "Couldn't load the leaderboard"
    : !data
      ? "Loading leaderboard"
      : `${criticCount} ${criticCount === 1 ? "critic" : "critics"} shown with ${minPicks} or more picks`;

  return (
    <div>
      <div
        role="group"
        aria-labelledby={minPicksLabelId}
        className="flex flex-wrap items-center gap-2 mb-4"
      >
        <span id={minPicksLabelId} className="font-mono text-label-sm text-ufc-gray-2 tracking-[2px] mr-1">
          MIN PICKS
        </span>
        {MIN_PICK_OPTIONS.map((n) => {
          const active = n === minPicks;
          return (
            <button
              key={n}
              type="button"
              aria-pressed={active}
              onClick={() => setMinPicks(n)}
              className={`min-w-[40px] px-3 py-1.5 font-mono text-label-sm tracking-[2px] border transition-colors duration-fast ease-mech ${
                active
                  ? "bg-white border-white text-ufc-black"
                  : "border-ufc-border text-ufc-gray-1 hover:border-white hover:text-white"
              }`}
            >
              {n}
            </button>
          );
        })}
      </div>
      <p role="status" className="sr-only">
        {status}
      </p>

      {failed ? (
        <ErrorState
          title="Couldn't load the leaderboard"
          body="The leaderboard API returned an error."
          retry={() => setAttempt((n) => n + 1)}
        />
      ) : !data ? (
        <div className="py-4">
          <Skeleton kind="row" count={8} />
        </div>
      ) : data.rows.length === 0 ? (
        <EmptyState
          label="NO SCORED PICKS"
          title="Nobody qualifies yet"
          body={`No critic has ${minPicks} or more picks on decided fights. Lower MIN PICKS, or wait for results to come in.`}
        />
      ) : (
        <>
          <div role="region" aria-label="Critic leaderboard" tabIndex={0} className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-mono-data tabular-nums">
              <caption className="sr-only">
                Critic leaderboard ranked by Wilson lower bound of hit rate
              </caption>
              <thead>
                <tr className="border-b-2 border-ufc-border text-left font-mono text-label-sm text-ufc-gray-2 tracking-[2px]">
                  <th scope="col" className="py-2 pr-2 font-normal w-8">#</th>
                  <th scope="col" className="py-2 pr-2 font-normal">CRITIC</th>
                  <th scope="col" className="py-2 pr-2 font-normal hidden md:table-cell">GROUP</th>
                  <th scope="col" className="py-2 pr-2 font-normal text-right hidden sm:table-cell">PICKS</th>
                  <th scope="col" className="py-2 pr-2 font-normal text-right">W-L</th>
                  <th scope="col" className="py-2 pr-2 font-normal text-right hidden sm:table-cell">HIT</th>
                  <th scope="col" className="py-2 pr-2 font-normal sm:pl-4">
                    <abbr title="95% Wilson lower bound of the hit rate" className="no-underline">WILSON</abbr>
                  </th>
                  <th scope="col" className="py-2 pr-2 font-normal text-right">UNITS</th>
                  <th scope="col" className="py-2 font-normal hidden lg:table-cell">FORM</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => {
                  const special = row.kind !== "critic";
                  return (
                    <tr
                      key={row.source_name}
                      className={
                        special
                          ? "border-2 border-ufc-gold bg-ufc-dark"
                          : "border-b border-ufc-border-soft"
                      }
                    >
                      <td className={`py-2.5 pr-2 font-display text-display-sm ${special ? "pl-2 text-ufc-gold" : "text-white"}`}>
                        {row.rank}
                      </td>
                      <th scope="row" className="py-2.5 pr-2 text-left font-normal max-w-[108px] min-[360px]:max-w-[140px] sm:max-w-none">
                        <div className={`font-display text-body tracking-wide uppercase truncate ${special ? "text-ufc-gold" : "text-white"}`}>
                          {row.label}
                        </div>
                        <div className="md:hidden font-mono text-label-sm text-ufc-gray-2 uppercase truncate">
                          {row.group}
                          {row.picks < SMALL_SAMPLE ? ` · N ${row.picks}` : ""}
                        </div>
                        {/* HIT has no column below sm (UNITS keeps its place), so it goes here. */}
                        <div className="sm:hidden font-mono text-label-sm text-ufc-gray-2 uppercase">
                          HIT {pct(row.hit_rate)}
                        </div>
                      </th>
                      <td className="py-2.5 pr-2 hidden md:table-cell text-ufc-gray-1 uppercase text-label-md">
                        {row.group}
                      </td>
                      <td className="py-2.5 pr-2 text-right hidden sm:table-cell text-ufc-gray-1">{row.picks}</td>
                      <td className="py-2.5 pr-2 text-right text-white whitespace-nowrap">
                        {row.correct}-{row.wrong}
                      </td>
                      <td className="py-2.5 pr-2 text-right text-white hidden sm:table-cell">{pct(row.hit_rate)}</td>
                      <td className="py-2.5 pr-2 sm:pl-4 text-white">
                        <WilsonBar row={row} />
                      </td>
                      <td
                        className={`py-2.5 pr-2 text-right whitespace-nowrap ${
                          row.units === null
                            ? "text-ufc-gray-2"
                            : row.units > 0
                              ? "text-ufc-teal"
                              : row.units < 0
                                ? "text-ufc-red"
                                : "text-ufc-gray-1"
                        }`}
                        title={row.units === null ? "No prices recorded" : `${row.priced} priced picks, ROI ${pct(row.roi ?? 0)}`}
                      >
                        {formatUnits(row.units)}
                      </td>
                      <td className="py-2.5 hidden lg:table-cell">
                        <FormDots form={row.form} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="mt-4 font-mono text-label-sm text-ufc-gray-2 tracking-[2px] uppercase max-w-3xl">
            {data.resolvedFights} decided fight{data.resolvedFights === 1 ? "" : "s"}. Small samples: ranked by
            the 95% Wilson lower bound, the hit rate the record supports with confidence, so a short hot
            streak ranks below a long steady one. Bar: lower bound, white tick: raw hit rate. Units: profit
            at 1 unit flat stakes on picks with a recorded price. Gold rows are the AI model and the
            critic consensus (majority pick, split fights left out).
          </p>
        </>
      )}
    </div>
  );
}
