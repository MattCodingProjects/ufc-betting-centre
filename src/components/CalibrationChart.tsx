"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { CalibrationBucket } from "@/lib/accuracy";

/**
 * Calibration plot: x is the AI's average confidence in a bucket, y the share
 * of those picks that won. Points on the diagonal are perfectly calibrated;
 * below it the model was overconfident, above it underconfident.
 *
 * One series, so no legend box: the section title names it and the diagonal
 * is labelled directly. Each point is focusable and shows a tooltip; the page
 * renders the same numbers as a table (the chart's table view).
 *
 * Colours are existing tokens only: gold marks (the app's AI colour, checked
 * against the #0d0d0d surface with the dataviz palette validator), #333 for
 * the reference diagonal, #1f1f1f hairline grid, #888 mono axis text.
 */

const HEIGHT = 320;
const M = { top: 28, right: 16, bottom: 40, left: 44 };
const X_MIN = 0.5;
const X_TICKS = [0.5, 0.6, 0.7, 0.8, 0.9, 1];
const Y_TICKS = [0, 0.25, 0.5, 0.75, 1];

const GOLD = "#b8860b";
const SURFACE = "#0d0d0d";
const GRID = "#1f1f1f";
const REF = "#333333";
const AXIS_TEXT = "#888888";
const SOFT_TEXT = "#808080";

const pct = (x: number) => `${Math.round(x * 100)}%`;

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const box = (cx: number, cy: number, w: number, h: number): Box => ({
  x0: cx - w / 2,
  y0: cy - h / 2,
  x1: cx + w / 2,
  y1: cy + h / 2,
});
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
// JetBrains Mono advance is 0.6em; at 10px that is 6px per character.
const textWidth = (s: string) => s.length * 6;

interface Point {
  bucket: CalibrationBucket;
  px: number;
  py: number;
  label: string;
}

export default function CalibrationChart({ buckets }: { buckets: CalibrationBucket[] }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);
  // Escape hides the tooltip (WCAG 1.4.13) but keeps the point's focus ring.
  const [tipDismissed, setTipDismissed] = useState(false);

  function show(i: number) {
    setActive(i);
    setTipDismissed(false);
  }

  useEffect(() => {
    if (active === null) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setTipDismissed(true);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [active]);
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

  const plotW = width - M.left - M.right;
  const plotH = HEIGHT - M.top - M.bottom;
  const x = (v: number) => M.left + ((Math.min(1, Math.max(X_MIN, v)) - X_MIN) / (1 - X_MIN)) * plotW;
  const y = (v: number) => M.top + (1 - v) * plotH;

  const points: Point[] = buckets
    .filter((b) => b.n > 0 && b.predicted_avg !== null && b.hit_rate !== null)
    .map((b) => ({
      bucket: b,
      px: x(b.predicted_avg!),
      py: y(b.hit_rate!),
      label: `Confidence ${pct(b.lo)} to ${pct(b.hi)}: ${b.n} pick${b.n === 1 ? "" : "s"}, average confidence ${pct(
        b.predicted_avg!
      )}, won ${pct(b.hit_rate!)}`,
    }));
  const total = points.reduce((s, p) => s + p.bucket.n, 0);

  const summary = points.length
    ? `${total} decided AI picks in ${points.length} confidence buckets. ` +
      points.map((p) => p.label).join(". ") +
      "."
    : "No decided AI picks yet.";

  // Label placement: "N=6" above each point, else below, else right; a
  // label that fits nowhere is left to the tooltip and the table view.
  const markers: Box[] = points.map((p) => box(p.px, p.py, 14, 14));
  const placed: Box[] = [];
  const inPlot = (b: Box) => b.x0 >= M.left && b.x1 <= width - M.right && b.y0 >= M.top - 4 && b.y1 <= HEIGHT - M.bottom;
  const nLabels = points.map((p) => {
    const text = `N=${p.bucket.n}`;
    const w = textWidth(text);
    const spots = [
      [p.px, p.py - 15],
      [p.px, p.py + 15],
      [p.px + 10 + w / 2, p.py],
    ];
    for (const [cx, cy] of spots) {
      const b = box(cx, cy, w + 4, 14);
      if (inPlot(b) && !markers.some((m) => overlaps(b, m)) && !placed.some((o) => overlaps(b, o))) {
        placed.push(b);
        return { cx, cy, text };
      }
    }
    return null;
  });
  // Region hints, drawn only where they clear every point and label.
  const hints = [
    { text: "UNDERCONFIDENT ↑", x: x(X_MIN) + 6, y: y(1) + 14, anchor: "start" as const },
    { text: "OVERCONFIDENT ↓", x: x(1) - 4, y: y(0) - 8, anchor: "end" as const },
  ].filter((h) => {
    const w = textWidth(h.text);
    const cx = h.anchor === "start" ? h.x + w / 2 : h.x - w / 2;
    const b = box(cx, h.y - 4, w + 8, 18);
    return ![...markers, ...placed].some((o) => overlaps(b, o));
  });

  const linePath = points.map((p, i) => `${i ? "L" : "M"}${p.px.toFixed(1)},${p.py.toFixed(1)}`).join(" ");
  const activePoint = active === null ? null : points[active] ?? null;

  // Tooltip box, kept inside the chart horizontally.
  const TIP_W = 176;
  const tipLeft = activePoint ? Math.min(Math.max(activePoint.px - TIP_W / 2, 0), width - TIP_W) : 0;
  const tipAbove = activePoint ? activePoint.py > 96 : true;

  return (
    <div ref={wrapRef} className="relative w-full" style={{ height: HEIGHT }}>
      <svg
        width={width}
        height={HEIGHT}
        role="group"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="block max-w-full"
        onPointerLeave={() => setActive(null)}
      >
        <title id={titleId}>AI calibration: confidence against actual win rate</title>
        <desc id={descId}>
          {summary} Points on the diagonal are perfectly calibrated; points below it mean the model was
          overconfident.
        </desc>

        {/* grid + y ticks */}
        {Y_TICKS.map((t) => (
          <g key={`y${t}`} aria-hidden="true">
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
              {pct(t)}
            </text>
          </g>
        ))}
        {/* x ticks */}
        {X_TICKS.map((t) => (
          <g key={`x${t}`} aria-hidden="true">
            <line x1={x(t)} x2={x(t)} y1={M.top} y2={HEIGHT - M.bottom} stroke={GRID} strokeWidth={1} />
            <text
              x={x(t)}
              y={HEIGHT - M.bottom + 16}
              textAnchor={t === 1 ? "end" : t === X_MIN ? "start" : "middle"}
              fontSize={10}
              fill={AXIS_TEXT}
              className="font-mono tabular-nums"
            >
              {pct(t)}
            </text>
          </g>
        ))}
        {/* axis titles */}
        <text
          x={M.left}
          y={M.top - 12}
          fontSize={10}
          fill={AXIS_TEXT}
          letterSpacing={1.5}
          className="font-mono"
          aria-hidden="true"
        >
          ACTUALLY WON
        </text>
        <text
          x={width - M.right}
          y={HEIGHT - 6}
          textAnchor="end"
          fontSize={10}
          fill={AXIS_TEXT}
          letterSpacing={1.5}
          className="font-mono"
          aria-hidden="true"
        >
          AI CONFIDENCE
        </text>
        {/* baseline */}
        <line
          x1={M.left}
          x2={width - M.right}
          y1={y(0)}
          y2={y(0)}
          stroke={REF}
          strokeWidth={1}
          aria-hidden="true"
        />

        {/* perfect calibration reference */}
        <line
          x1={x(X_MIN)}
          y1={y(X_MIN)}
          x2={x(1)}
          y2={y(1)}
          stroke={REF}
          strokeWidth={2}
          aria-hidden="true"
        />
        <text
          x={x(1) - 4}
          y={y(1) + 16}
          textAnchor="end"
          fontSize={10}
          fill={AXIS_TEXT}
          className="font-mono"
          aria-hidden="true"
        >
          PERFECT
        </text>
        {hints.map((h) => (
          <text
            key={h.text}
            x={h.x}
            y={h.y}
            textAnchor={h.anchor}
            fontSize={10}
            fill={SOFT_TEXT}
            className="font-mono"
            aria-hidden="true"
          >
            {h.text}
          </text>
        ))}

        {/* the series */}
        {points.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke={GOLD}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            aria-hidden="true"
          />
        )}
        {points.map((p, i) => {
          const nLabel = nLabels[i];
          return (
            <g
              key={p.bucket.lo}
              tabIndex={0}
              role="img"
              aria-label={p.label}
              className="cursor-default outline-none"
              onPointerEnter={() => show(i)}
              onFocus={() => show(i)}
              onBlur={() => setActive((cur) => (cur === i ? null : cur))}
            >
              {/* hit area, larger than the mark */}
              <circle cx={p.px} cy={p.py} r={14} fill="transparent" />
              {active === i && (
                <circle cx={p.px} cy={p.py} r={9} fill="none" stroke="#ffffff" strokeWidth={2} />
              )}
              <circle cx={p.px} cy={p.py} r={5} fill={GOLD} stroke={SURFACE} strokeWidth={2} />
              {nLabel && (
                <text
                  x={nLabel.cx}
                  y={nLabel.cy}
                  dy="0.32em"
                  textAnchor="middle"
                  fontSize={10}
                  fill="#ffffff"
                  className="font-mono tabular-nums"
                  aria-hidden="true"
                >
                  {nLabel.text}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {activePoint && !tipDismissed && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute border-2 border-white bg-ufc-darker px-3 py-2 font-mono"
          style={{
            width: TIP_W,
            left: tipLeft,
            top: tipAbove ? activePoint.py - 76 : activePoint.py + 18,
          }}
        >
          <div className="text-white text-mono-data tabular-nums">
            WON {pct(activePoint.bucket.hit_rate!)}
            <span className="text-ufc-gray-1"> · CONF {pct(activePoint.bucket.predicted_avg!)}</span>
          </div>
          <div className="text-label-sm text-ufc-gray-1 mt-1">
            {activePoint.bucket.n} PICK{activePoint.bucket.n === 1 ? "" : "S"} · {pct(activePoint.bucket.lo)} TO{" "}
            {pct(activePoint.bucket.hi)}
          </div>
        </div>
      )}
    </div>
  );
}
