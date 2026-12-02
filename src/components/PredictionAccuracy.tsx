"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { AccuracyDetail } from "@/lib/accuracy";

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; data: Pick<AccuracyDetail, "accuracy" | "correct" | "total" | "brier"> };

// Every line below has the same minimum height in all three states (loading,
// error, ready), so at default text spacing the panel never changes size when
// the data arrives and the content under it does not jump. Minimums, not fixed
// heights, so user text spacing can grow a line instead of overlapping the next.
const SHIMMER =
  "bg-[linear-gradient(90deg,#1f1f1f_0%,#333_50%,#1f1f1f_100%)] bg-[length:200%_100%] animate-[skeleton_1.4s_linear_infinite] motion-reduce:animate-none";

function Placeholder({ className }: { className: string }) {
  return <span aria-hidden="true" className={`block ${SHIMMER} ${className}`} />;
}

export default function PredictionAccuracy() {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    const ctrl = new AbortController();
    async function load() {
      try {
        const res = await fetch("/api/accuracy?detail=1", { signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setState({ kind: "ready", data: await res.json() });
      } catch {
        if (!ctrl.signal.aborted) setState({ kind: "error" });
      }
    }
    load();
    return () => ctrl.abort();
  }, []);

  const data = state.kind === "ready" ? state.data : null;
  const loading = state.kind === "loading";
  const noData = !data || data.accuracy === null;
  const accuracyColor = noData
    ? "text-ufc-gray-2"
    : data.accuracy! >= 60
      ? "text-ufc-teal"
      : data.accuracy! >= 45
        ? "text-ufc-gold"
        : "text-ufc-red";

  const brierLine = loading
    ? null
    : state.kind === "error"
      ? "ACCURACY UNAVAILABLE"
      : data?.brier == null
        ? "BRIER N/A · COIN FLIP 0.250"
        : `BRIER ${data.brier.toFixed(3)} · COIN FLIP 0.250`;

  return (
    <section
      aria-labelledby="ai-accuracy-label"
      aria-busy={loading}
      className="border-2 border-white bg-ufc-dark mb-6 grid grid-cols-1 sm:grid-cols-[1.4fr_1fr]"
    >
      <div className="p-6 border-b-2 sm:border-b-0 sm:border-r-2 border-ufc-border-soft">
        <div id="ai-accuracy-label" className="font-mono text-label-sm text-ufc-gold">
          AI PREDICTION ACCURACY
        </div>
        <div className="min-h-[103px] mt-1 flex items-end">
          {loading ? (
            <>
              <span className="sr-only" role="status">
                Loading accuracy
              </span>
              <Placeholder className="h-[88px] w-[200px] max-w-full" />
            </>
          ) : (
            <div className={`font-display text-[120px] leading-[0.85] tracking-tighter ${accuracyColor}`}>
              {noData ? "N/A" : `${data.accuracy}`}
              {!noData && <span className="text-[56px]">%</span>}
            </div>
          )}
        </div>
        <div className="font-mono text-label-sm text-ufc-gray-1 mt-2 min-h-[14px]">
          {loading ? <Placeholder className="h-[14px] w-[180px] max-w-full" /> : brierLine}
        </div>
      </div>
      <div className="bg-ufc-darker p-6 flex flex-col justify-center">
        <div className="font-mono text-label-sm text-ufc-gray-2">FIGHTS RESOLVED</div>
        <div className="min-h-[58px] mt-1 flex items-end">
          {loading ? (
            <Placeholder className="h-[50px] w-[120px]" />
          ) : (
            <div className="font-display text-[64px] text-white leading-[0.9] tracking-tighter">
              {data ? data.correct : "N/A"}
              {data && <span className="text-ufc-gray-2 text-[36px]">/{data.total}</span>}
            </div>
          )}
        </div>
        <div className="font-mono text-label-sm text-ufc-gray-2 mt-2 min-h-[14px]">
          {loading ? (
            <Placeholder className="h-[14px] w-[160px] max-w-full" />
          ) : !data ? (
            "TRY AGAIN LATER"
          ) : noData ? (
            "AWAITING FIRST RESULTS"
          ) : (
            `${data.correct} CORRECT · ${data.total - data.correct} MISSED`
          )}
        </div>
        <div className="mt-3 min-h-[17px] text-label-md">
          <Link
            href="/accuracy"
            className="font-mono text-label-md text-white hover:text-ufc-gold transition-colors duration-fast ease-mech"
          >
            BREAKDOWN →
          </Link>
        </div>
      </div>
    </section>
  );
}
