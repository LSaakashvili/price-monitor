import { scaleLinear } from "d3-scale";
import { area, curveMonotoneX, curveStepAfter, line } from "d3-shape";
import { useId } from "react";

// A tiny trend line for table rows. Green if the last value is below the first, red if
// above. Gaps (null) are days when nothing was in stock.

export function Sparkline({ values, width = 96, height = 26 }: { values: (number | null)[]; width?: number; height?: number }) {
  const known = values.flatMap((v, i) => (v == null ? [] : [{ i, v }]));
  if (known.length < 2) return <span className="inline-block text-2xs text-faint" style={{ width }}>–</span>;

  const first = known[0]!.v;
  const last = known.at(-1)!;
  const color = last.v < first ? "var(--color-down)" : last.v > first ? "var(--color-up)" : "var(--color-faint)";
  const lo = Math.min(...known.map((k) => k.v));
  const hi = Math.max(...known.map((k) => k.v));

  const x = scaleLinear().domain([0, values.length - 1]).range([1, width - 3]);
  const y = scaleLinear()
    .domain(lo === hi ? [lo - 1, hi + 1] : [lo, hi])
    .range([height - 3, 3]);
  const path = line<number | null>()
    .defined((v) => v != null)
    .x((_, i) => x(i))
    .y((v) => y(v!))
    .curve(curveStepAfter);

  return (
    <svg width={width} height={height} className="block overflow-visible" aria-hidden>
      <path d={path(values) ?? ""} fill="none" stroke={color} strokeWidth={1.25} strokeLinejoin="round" />
      <circle cx={x(last.i)} cy={y(last.v)} r={2} fill={color} />
    </svg>
  );
}

/**
 * A small filled trend for stat cards: one series, no axes, the last value marked.
 * Stretches to the width of its container.
 */
export function TrendArea({ values, color, height = 44 }: { values: number[]; color: string; height?: number }) {
  const id = useId();
  if (values.length < 2) return null;

  // Drawn in a 100-wide box and stretched; the stroke keeps its width thanks to non-scaling-stroke.
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const x = scaleLinear().domain([0, values.length - 1]).range([0, 100]);
  const y = scaleLinear()
    .domain(lo === hi ? [lo - 1, hi + 1] : [lo, hi])
    .range([height - 4, 4]);
  const shape = area<number>()
    .x((_, i) => x(i))
    .y0(height)
    .y1((v) => y(v))
    .curve(curveMonotoneX);
  const edge = line<number>()
    .x((_, i) => x(i))
    .y((v) => y(v))
    .curve(curveMonotoneX);

  return (
    <div className="relative" style={{ height }}>
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.28} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <path d={shape(values) ?? ""} fill={`url(#${id})`} />
        <path d={edge(values) ?? ""} fill="none" stroke={color} strokeWidth={1.75} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      {/* The end dot sits outside the stretched SVG so it stays round. */}
      <span
        className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-panel"
        style={{ left: "100%", top: y(values.at(-1)!), background: color }}
      />
    </div>
  );
}
