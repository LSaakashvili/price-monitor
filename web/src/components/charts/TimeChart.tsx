import { bisector } from "d3-array";
import { scaleLinear, scaleTime } from "d3-scale";
import { area, curveMonotoneX, curveStepAfter, line } from "d3-shape";
import { type PointerEvent, useCallback, useId, useMemo, useState } from "react";
import { cx } from "../ui";

// A multi-series time chart with a crosshair: hover anywhere and see every series' value
// at that moment. Prices hold until they change, so price charts use step lines; values
// are carried forward from each series' last point, exactly like a shopper would see.

export type ChartPoint = { t: number; v: number | null };

export type ChartSeries = {
  id: string;
  label: string;
  color: string;
  points: ChartPoint[];
  /** Drawn thicker and on top. */
  emphasis?: boolean;
};

type Props = {
  series: ChartSeries[];
  height?: number;
  step?: boolean;
  /** Shade the area under the first series. */
  area?: boolean;
  yFormat: (value: number) => string;
  /** Short date label for the x axis. */
  xFormat: (t: number) => string;
  /** Longer date label for the tooltip. */
  tooltipTitle: (t: number) => string;
  /** A horizontal reference line, e.g. a target price or the 100 of an index. */
  reference?: { value: number; label: string };
  className?: string;
};

const margin = { top: 12, right: 16, bottom: 28, left: 64 };
const byTime = bisector<ChartPoint, number>((p) => p.t);

export function TimeChart({ series, height = 260, step, area: shade, yFormat, xFormat, tooltipTitle, reference, className }: Props) {
  const [ref, width] = useWidth();
  const gradientId = useId();
  const [hoverT, setHoverT] = useState<number | null>(null);

  const innerW = Math.max(0, width - margin.left - margin.right);
  const innerH = height - margin.top - margin.bottom;

  const { x, y, times } = useMemo(() => {
    const all = series.flatMap((s) => s.points);
    const values = all.flatMap((p) => (p.v == null ? [] : [p.v]));
    if (reference) values.push(reference.value);
    const ts = all.map((p) => p.t);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const pad = (hi - lo || Math.abs(hi) * 0.05 || 1) * 0.12;
    return {
      x: scaleTime()
        .domain([Math.min(...ts), Math.max(...ts)])
        .range([0, innerW]),
      y: scaleLinear()
        .domain([lo - pad, hi + pad])
        .range([innerH, 0])
        .nice(5),
      times: [...new Set(ts)].sort((a, b) => a - b),
    };
  }, [series, reference, innerW, innerH]);

  if (!series.some((s) => s.points.length)) return <div className={cx("grid place-items-center text-xs text-faint", className)} style={{ height }}>No data yet</div>;

  const curve = step ? curveStepAfter : curveMonotoneX;
  const path = line<ChartPoint>()
    .defined((p) => p.v != null)
    .x((p) => x(p.t))
    .y((p) => y(p.v!))
    .curve(curve);
  const fill = area<ChartPoint>()
    .defined((p) => p.v != null)
    .x((p) => x(p.t))
    .y0(innerH)
    .y1((p) => y(p.v!))
    .curve(curve);

  // Lines stop at their last point; extend each to "now" (the right edge) so a price that
  // hasn't changed doesn't look like it disappeared.
  const extended = series.map((s) => {
    const last = s.points.at(-1);
    const end = times.at(-1)!;
    return last && last.t < end && step ? { ...s, points: [...s.points, { t: end, v: last.v }] } : s;
  });

  const onMove = (event: PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const t = x.invert(event.clientX - box.left).getTime();
    // Snap to the nearest moment that has data.
    const i = bisector((v: number) => v).center(times, t);
    setHoverT(times[i] ?? null);
  };

  const hovered =
    hoverT === null
      ? []
      : series
          .map((s) => {
            const i = byTime.right(s.points, hoverT) - 1;
            return { s, v: i >= 0 ? s.points[i]!.v : null };
          })
          .filter((h) => h.v != null)
          .sort((a, b) => a.v! - b.v!);

  // The emphasised series (the home store) gets a soft fill under its line; with "area" set,
  // the first series does instead.
  const filled = shade ? extended[0] : extended.find((s) => s.emphasis);

  const hx = hoverT === null ? 0 : x(hoverT);
  const tooltipLeft = hx + margin.left + 14;
  const flip = tooltipLeft + 200 > width;

  return (
    // box-content: the height is the plot's own, so padding passed in className adds to it.
    <div ref={ref} className={cx("relative box-content select-none", className)} style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} className="block overflow-visible">
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={filled?.color} stopOpacity={shade ? 0.24 : 0.1} />
              <stop offset="100%" stopColor={filled?.color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <g transform={`translate(${margin.left},${margin.top})`}>
            {y.ticks(5).map((tick) => (
              <g key={tick} transform={`translate(0,${y(tick)})`}>
                <line x2={innerW} stroke="var(--color-line-soft)" strokeDasharray="2 5" />
                <text x={-14} dy="0.32em" textAnchor="end" className="num fill-faint text-[10.5px]">
                  {yFormat(tick)}
                </text>
              </g>
            ))}
            {x.ticks(Math.max(2, Math.floor(innerW / 110))).map((tick) => (
              <text key={tick.getTime()} x={x(tick)} y={innerH + 19} textAnchor="middle" className="num fill-faint text-[10.5px]">
                {xFormat(tick.getTime())}
              </text>
            ))}

            {reference && (
              <g transform={`translate(0,${y(reference.value)})`}>
                <line x2={innerW} stroke="var(--color-muted)" strokeDasharray="3 4" opacity={0.7} />
              </g>
            )}

            {filled && <path d={fill(filled.points) ?? ""} fill={`url(#${gradientId})`} />}
            {[...extended]
              .sort((a, b) => Number(Boolean(a.emphasis)) - Number(Boolean(b.emphasis)))
              .map((s) => (
                <path
                  key={s.id}
                  d={path(s.points) ?? ""}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.emphasis ? 2.25 : 1.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  opacity={s.emphasis ? 1 : 0.8}
                />
              ))}

            {/* Where each line ends: the latest value, ringed in the surface colour. */}
            {hoverT === null &&
              extended.map((s) => {
                const last = s.points.findLast((p) => p.v != null);
                return last ? <circle key={s.id} cx={x(last.t)} cy={y(last.v!)} r={s.emphasis ? 4 : 3} fill={s.color} stroke="var(--color-panel)" strokeWidth={2} /> : null;
              })}

            {reference && (
              // After the lines and with a halo in the panel colour, so it stays readable on top of them.
              <text
                x={innerW}
                y={y(reference.value) - 6}
                textAnchor="end"
                paintOrder="stroke"
                stroke="var(--color-panel)"
                strokeWidth={4}
                strokeLinejoin="round"
                className="fill-muted text-[10.5px] font-medium"
              >
                {reference.label}
              </text>
            )}

            {hoverT !== null && (
              <g>
                <line x1={hx} x2={hx} y2={innerH} stroke="var(--color-fg)" strokeOpacity={0.18} />
                {hovered.map(({ s, v }) => (
                  <circle key={s.id} cx={hx} cy={y(v!)} r={4} fill={s.color} stroke="var(--color-panel)" strokeWidth={2} />
                ))}
              </g>
            )}

            <rect width={innerW} height={innerH} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHoverT(null)} />
          </g>
        </svg>
      )}

      {hoverT !== null && hovered.length > 0 && (
        <div
          className="pointer-events-none absolute z-10 min-w-48 rounded-xl border border-line bg-raised/85 px-3.5 py-2.5 shadow-[inset_0_1px_0_#ffffff0f,0_12px_32px_-8px_#000000cc] backdrop-blur-xl"
          style={{ top: margin.top, left: flip ? undefined : tooltipLeft, right: flip ? width - hx - margin.left + 14 : undefined }}
        >
          <p className="mb-2 text-2xs font-medium text-faint">{tooltipTitle(hoverT)}</p>
          {hovered.map(({ s, v }) => (
            <div key={s.id} className="flex items-center gap-2 py-0.5 text-xs">
              <span className="h-2.5 w-1 rounded-full" style={{ background: s.color }} />
              <span className="flex-1 text-muted">{s.label}</span>
              <span className="num font-medium">{yFormat(v!)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The width of whatever element gets the returned ref, kept up to date as the layout changes.
 * A callback ref rather than an effect: the chart's element only exists once there is data,
 * which can be several renders after the component first mounts.
 */
function useWidth() {
  const [width, setWidth] = useState(0);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    // Observing reports the current size straight away, measured inside any padding.
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}
