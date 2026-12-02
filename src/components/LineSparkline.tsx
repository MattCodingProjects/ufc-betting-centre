interface Props {
  /** Decimal prices, oldest first. */
  prices: number[];
  /** Accessible description, e.g. "Line history for X: open +150, now +130". */
  label: string;
  width?: number;
  height?: number;
}

/**
 * Inline SVG sparkline of a price history, drawn as implied probability so
 * the line rises when the side shortens. Teal when it shortened from open,
 * red when it drifted, gray when flat.
 */
export default function LineSparkline({ prices, label, width = 96, height = 24 }: Props) {
  const valid = prices.filter((p) => Number.isFinite(p) && p > 1);
  if (valid.length === 0) {
    return (
      <svg width={width} height={height} role="img" aria-label={`${label}: no history`} className="block shrink-0">
        <line
          x1={0}
          y1={height / 2}
          x2={width}
          y2={height / 2}
          className="stroke-ufc-border"
          strokeWidth={1}
          strokeDasharray="2 3"
        />
      </svg>
    );
  }

  const probs = valid.map((p) => 1 / p);
  const min = Math.min(...probs);
  const max = Math.max(...probs);
  const span = max - min;
  const pad = 2;
  const x = (i: number) => (valid.length === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (valid.length - 1));
  const y = (p: number) => (span < 1e-9 ? height / 2 : pad + (1 - (p - min) / span) * (height - 2 * pad));
  const points = probs.map((p, i) => `${x(i).toFixed(1)},${y(p).toFixed(1)}`).join(" ");

  const first = probs[0];
  const last = probs[probs.length - 1];
  const tone =
    last - first > 1e-6 ? "stroke-ufc-teal" : first - last > 1e-6 ? "stroke-ufc-red" : "stroke-ufc-gray-1";
  const dotTone =
    last - first > 1e-6 ? "fill-ufc-teal" : first - last > 1e-6 ? "fill-ufc-red" : "fill-ufc-gray-1";

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      className="block shrink-0"
    >
      {valid.length > 1 && (
        <polyline points={points} fill="none" className={tone} strokeWidth={1.5} strokeLinejoin="miter" />
      )}
      <rect
        x={x(valid.length - 1) - 2}
        y={y(last) - 2}
        width={4}
        height={4}
        className={dotTone}
      />
    </svg>
  );
}
