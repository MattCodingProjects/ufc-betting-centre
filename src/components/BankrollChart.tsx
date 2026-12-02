"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { BankrollPoint } from "@/lib/bets";
import { formatMoney, formatSignedMoney } from "@/lib/odds";

/**
 * Bankroll curve: the starting bankroll, then the bankroll after each
 * settled bet in settlement order (x is the bet's position, y money).
 *
 * One series, so no legend box: the section title names it. The start is a
 * labelled reference line and the last value is labelled at the line's end;
 * everything else is in the crosshair tooltip (pointer, or focus plus the
 * arrow keys) and in the table view the page renders under the chart.
 *
 * Colours are existing tokens only: gold line (validated against the
 * #0d0d0d surface with the dataviz palette validator, as CalibrationChart),
 * #333 reference line, #1f1f1f hairline grid, #888 mono axis text.
 */

const HEIGHT = 260;
const M = { top: 24, right: 20, bottom: 32, left: 64 };

const GOLD = "#b8860b";
const SURFACE = "#0d0d0d";
const GRID = "#1f1f1f";
const REF = "#333333";
const AXIS_TEXT = "#888888";

// JetBrains Mono advance is 0.6em; at 10px that is 6px per character.
const textWidth = (s: string) => s.length * 6;

/** Round tick step (1, 2 or 5 times a power of ten) giving about `count` ticks. */
function niceStep(range: number, count: number): number {
  const raw = range / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) if (m * pow >= raw) return m * pow;
  return 10 * pow;
}

function tickLabel(v: number): string {
  return Math.abs(v) >= 10_000 ? `$${Math.round(v / 1000)}K` : formatMoney(v);
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric" }).toUpperCase();
}

interface Props {
  start: number;
  points: BankrollPoint[];
}

export default function BankrollChart({ start, points }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(240, Math.floor(el.clientWidth)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const values = [start, ...points.map((p) => start + p.cumulative)];
  const n = values.length - 1;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = Math.max(hi - lo, Math.max(1, start * 0.02));
  const step = niceStep(span, 4);
  const yMin = Math.floor((lo - span * 0.08) / step) * step;
  const yMax = Math.ceil((hi + span * 0.08) / step) * step;
  const ticks: number[] = [];
  for (let t = yMin; t <= yMax + step / 2; t += step) ticks.push(Math.round(t * 100) / 100);

  const plotW = width - M.left - M.right;
  const plotH = HEIGHT - M.top - M.bottom;
  const x = (i: number) => M.left + (n === 0 ? plotW / 2 : (i / n) * plotW);
  const y = (v: number) => M.top + (1 - (v - yMin) / (yMax - yMin)) * plotH;

  const path = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const last = values[n];
  const change = last - start;

  const summary =
    n === 0
      ? `No settled bets yet. Bankroll ${formatMoney(start)}.`
      : `${n} settled bet${n === 1 ? "" : "s"}. Bankroll ${formatMoney(start)} at the start, ${formatMoney(
          last
        )} now (${formatSignedMoney(change)}). Lowest ${formatMoney(lo)}, highest ${formatMoney(hi)}.`;

  function pick(clientX: number) {
    const svg = wrapRef.current?.querySelector("svg");
    if (!svg || n === 0) return;
    const rect = svg.getBoundingClientRect();
    const px = clientX - rect.left;
    const i = Math.round(((px - M.left) / plotW) * n);
    setActive(Math.min(n, Math.max(0, i)));
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (n === 0) return;
    const cur = active ?? n;
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = Math.max(0, cur - 1);
    else if (e.key === "ArrowRight") next = Math.min(n, cur + 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n;
    else if (e.key === "Escape") {
      setActive(null);
      return;
    }
    if (next !== null) {
      e.preventDefault();
      setActive(next);
    }
  }

  const point = active === null ? null : active === 0 ? null : points[active - 1];
  const TIP_W = 200;
  const tipX = active === null ? 0 : Math.min(Math.max(x(active) - TIP_W / 2, 0), width - TIP_W);
  const tipAbove = active !== null && y(values[active]) > 90;

  // End label: above the last point, or below when that would leave the plot.
  const endText = formatMoney(last);
  const endY = y(last) - 12 < M.top + 4 ? y(last) + 18 : y(last) - 12;
  // Start label sits on the reference line at the left; it moves below when
  // the line starts too close to the top edge.
  const startText = `START ${formatMoney(start)}`;
  const startY = y(start) - 6 < M.top + 8 ? y(start) + 14 : y(start) - 6;

  return (
    <div
      ref={wrapRef}
      className="relative w-full outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
      style={{ height: HEIGHT }}
      tabIndex={n > 0 ? 0 : undefined}
      role="group"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onKeyDown={onKeyDown}
      onFocus={() => setActive((cur) => cur ?? (n > 0 ? n : null))}
      onBlur={() => setActive(null)}
      data-testid="bankroll-chart"
    >
      <svg
        width={width}
        height={HEIGHT}
        className="block max-w-full"
        aria-hidden="true"
        onPointerMove={(e) => pick(e.clientX)}
        onPointerLeave={() => setActive(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
            <text
              x={M.left - 8}
              y={y(t)}
              dy="0.32em"
              textAnchor="end"
              fontSize={10}
              fill={AXIS_TEXT}
              className="font-mono tabular-nums"
            >
              {tickLabel(t)}
            </text>
          </g>
        ))}

        {/* x labels: start and the last settled bet's date */}
        <text x={x(0)} y={HEIGHT - M.bottom + 16} fontSize={10} fill={AXIS_TEXT} className="font-mono">
          {n > 0 ? "START" : ""}
        </text>
        {n > 0 && (
          <text
            x={x(n)}
            y={HEIGHT - M.bottom + 16}
            textAnchor="end"
            fontSize={10}
            fill={AXIS_TEXT}
            className="font-mono tabular-nums"
          >
            BET {n} · {shortDate(points[n - 1].settledAt)}
          </text>
        )}
        <text x={M.left} y={M.top - 10} fontSize={10} fill={AXIS_TEXT} letterSpacing={1.5} className="font-mono">
          BANKROLL
        </text>

        {/* starting bankroll reference */}
        <line x1={M.left} x2={width - M.right} y1={y(start)} y2={y(start)} stroke={REF} strokeWidth={1} />
        {textWidth(startText) < plotW / 2 && (
          <text x={M.left + 4} y={startY} fontSize={10} fill={AXIS_TEXT} className="font-mono tabular-nums">
            {startText}
          </text>
        )}

        {n > 0 && (
          <path d={path} fill="none" stroke={GOLD} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        )}

        {active !== null && (
          <line x1={x(active)} x2={x(active)} y1={M.top} y2={HEIGHT - M.bottom} stroke="#ffffff" strokeWidth={1} />
        )}
        {active !== null && (
          <circle cx={x(active)} cy={y(values[active])} r={5} fill={GOLD} stroke={SURFACE} strokeWidth={2} />
        )}

        {/* end marker and value */}
        <circle cx={x(n)} cy={y(last)} r={4} fill={GOLD} stroke={SURFACE} strokeWidth={2} />
        {n > 0 && (
          <text
            x={x(n)}
            y={endY}
            textAnchor="end"
            fontSize={11}
            fill="#ffffff"
            className="font-mono tabular-nums"
          >
            {endText}
          </text>
        )}
      </svg>
      <span id={titleId} className="sr-only">
        Bankroll curve
      </span>
      <span id={descId} className="sr-only">
        {summary} {n > 0 ? "Use the left and right arrow keys to step through the bets." : ""}
      </span>

      {active !== null && (
        <div
          aria-live="polite"
          className="pointer-events-none absolute border-2 border-white bg-ufc-darker px-3 py-2 font-mono"
          style={{
            width: TIP_W,
            left: tipX,
            top: tipAbove ? y(values[active]) - 70 : y(values[active]) + 16,
          }}
          data-testid="bankroll-tooltip"
        >
          <div className="text-white text-mono-data tabular-nums">{formatMoney(values[active])}</div>
          <div className="text-label-sm text-ufc-gray-1 mt-1">
            {point
              ? `BET ${active} · ${point.status.toUpperCase()} ${formatSignedMoney(point.profit)} · ${shortDate(point.settledAt)}`
              : "STARTING BANKROLL"}
          </div>
        </div>
      )}
    </div>
  );
}
