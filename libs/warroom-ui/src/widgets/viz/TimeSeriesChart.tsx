// TimeSeriesChart — feature 20260904-130050 (FR-003). The canvas time-series
// chart, hand-rolled SVG per the dataviz method (research.md R1): a real clock
// axis, recessive gridlines, a gradient area under the first series, 2px round
// lines in FIXED-ORDER series colors, labeled dashed thresholds and markers, a
// pulsing "now" dot on a sliding window, and a crosshair + tooltip that lists
// EVERY series at the nearest timestamp. Renders to static markup with no
// pointer state (no window/document access at render time).
import React from 'react';
import type { ChartData, ChartSeries } from '@landfall/widget-catalog';
import { seriesColor, toneColor } from './palette';
import { useMeasure } from './useMeasure';

export interface TimeSeriesChartProps {
  series: ChartSeries[];
  thresholds?: ChartData['thresholds'];
  markers?: ChartData['markers'];
  window?: ChartData['window'];
  yAxis?: ChartData['yAxis'];
  height?: number;
  /** The window ends at "now" and slides on refresh: pulse the last point. */
  sliding?: boolean;
}

const PAD = { l: 40, r: 10, t: 12, b: 20 };

function parseT(t: string): number {
  // A bare integer ("0", "17") is a legacy INDEX, not a date, even though
  // Date.parse happily reads it as a year.
  if (/^\d{1,6}$/.test(t)) return NaN;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : NaN;
}

/** Every series' `t` must be a date for a time axis; otherwise it is an index axis. */
export function isTimeAxis(series: ChartSeries[]): boolean {
  return series.every((s) => s.points.every((p) => Number.isFinite(parseT(p.t))));
}

/** 3-5 "nice" ticks across [lo, hi]. */
export function niceTicks(lo: number, hi: number, count = 4): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const start = Math.ceil(lo / step) * step;
  const out: number[] = [];
  for (let v = start; v <= hi + step * 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}

/** Time ticks at round minutes/hours across the x domain. */
export function timeTicks(fromMs: number, toMs: number, count = 4): number[] {
  const span = toMs - fromMs;
  if (!(span > 0)) return [fromMs];
  const steps = [60e3, 2 * 60e3, 5 * 60e3, 10 * 60e3, 15 * 60e3, 30 * 60e3, 3600e3, 2 * 3600e3, 3 * 3600e3, 6 * 3600e3, 12 * 3600e3, 24 * 3600e3];
  const step = steps.find((s) => span / s <= count + 1) ?? 24 * 3600e3;
  const out: number[] = [];
  for (let t = Math.ceil(fromMs / step) * step; t <= toMs; t += step) out.push(t);
  return out;
}

export function fmtClock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function fmtValue(v: number, unit?: string, decimals?: number): string {
  const d = decimals ?? (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2);
  const s = v.toLocaleString(undefined, { maximumFractionDigits: d });
  return unit ? `${s}${unit.length <= 2 ? unit : ` ${unit}`}` : s;
}

interface Hover {
  x: number;
  tMs: number;
  values: Array<{ label: string; v: number | undefined; color: string; unit?: string; decimals?: number }>;
}

export function TimeSeriesChart({ series, thresholds = [], markers = [], window, yAxis, height = 220, sliding }: TimeSeriesChartProps): React.ReactElement {
  const [ref, width] = useMeasure<HTMLDivElement>(600);
  const gradId = React.useId().replace(/:/g, '');
  const [hover, setHover] = React.useState<Hover | null>(null);
  const drawable = series.filter((s) => s.points.length > 0 && s.points.every((p) => Number.isFinite(p.v)));
  const timeAxis = isTimeAxis(drawable);

  const w = Math.max(120, width);
  const h = height;
  const iw = w - PAD.l - PAD.r;
  const ih = h - PAD.t - PAD.b;

  if (!drawable.length) {
    return (
      <div ref={ref} className="wg-tschart wg-tschart--empty" style={{ height: h }}>
        <div className="wg-empty">No points in this window.</div>
      </div>
    );
  }

  // x domain
  let x0: number;
  let x1: number;
  if (timeAxis) {
    const all = drawable.flatMap((s) => s.points.map((p) => parseT(p.t)));
    const wf = window ? parseT(window.from) : NaN;
    const wt = window ? parseT(window.to) : NaN;
    x0 = Number.isFinite(wf) ? wf : Math.min(...all);
    x1 = Number.isFinite(wt) ? wt : Math.max(...all);
    if (!(x1 > x0)) x1 = x0 + 60e3;
  } else {
    x0 = 0;
    x1 = Math.max(1, ...drawable.map((s) => s.points.length - 1));
  }
  // y domain: from 0 (or the data minimum when negative) to the data/threshold maximum, padded
  const ys = drawable.flatMap((s) => s.points.map((p) => p.v)).concat(thresholds.map((t) => t.value));
  const dataMin = ys.length ? Math.min(...ys) : 0;
  const dataMax = ys.length ? Math.max(...ys) : 1;
  const y0 = yAxis?.min ?? Math.min(0, dataMin);
  let y1 = yAxis?.max ?? (dataMax > y0 ? dataMax + (dataMax - y0) * 0.12 : y0 + 1);
  if (!(y1 > y0)) y1 = y0 + 1; // a declared or degenerate domain never divides by zero

  const X = (t: number): number => PAD.l + ((t - x0) / (x1 - x0)) * iw;
  const Y = (v: number): number => PAD.t + ih - ((v - y0) / (y1 - y0)) * ih;
  const px = (s: ChartSeries, p: { t: string; v: number }, i: number): [number, number] => [X(timeAxis ? parseT(p.t) : i), Y(p.v)];

  const pathFor = (s: ChartSeries): string => s.points.map((p, i) => {
    const [x, y] = px(s, p, i);
    return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

  const yTicks = niceTicks(y0, y1, 3).filter((v) => v >= y0 && v <= y1);
  const xTicks = timeAxis ? timeTicks(x0, x1) : niceTicks(x0, x1, 4);
  const unit = drawable[0]?.unit ?? yAxis?.unit;

  const onMove = (e: React.PointerEvent<SVGSVGElement>): void => {
    if (!drawable.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const t = x0 + ((mx - PAD.l) / iw) * (x1 - x0);
    // nearest timestamp across all series
    let best: number | null = null;
    for (const s of drawable) {
      for (let i = 0; i < s.points.length; i++) {
        const pt = timeAxis ? parseT(s.points[i].t) : i;
        if (best === null || Math.abs(pt - t) < Math.abs(best - t)) best = pt;
      }
    }
    if (best === null) return;
    const values = drawable.map((s, i) => {
      const hit = s.points.find((p, j) => (timeAxis ? parseT(p.t) : j) === best);
      return { label: s.label, v: hit?.v, color: seriesColor(i), unit: s.unit, decimals: s.decimals };
    });
    setHover({ x: X(best), tMs: best, values });
  };

  const first = drawable[0];
  const lastPt = first && first.points.length ? px(first, first.points[first.points.length - 1], first.points.length - 1) : null;

  return (
    <div ref={ref} className="wg-tschart" style={{ height: h }}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="time series chart" onPointerMove={onMove} onPointerLeave={() => setHover(null)} style={{ display: 'block' }}>
        <defs>
          <linearGradient id={`g-${gradId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={seriesColor(0)} stopOpacity={0.25} />
            <stop offset="1" stopColor={seriesColor(0)} stopOpacity={0} />
          </linearGradient>
        </defs>
        {yTicks.map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={w - PAD.r} y1={Y(v)} y2={Y(v)} className="wg-grid" />
            <text x={PAD.l - 6} y={Y(v)} className="wg-axis-label" textAnchor="end" dominantBaseline="middle">
              {fmtValue(v, unit, v % 1 === 0 ? 0 : undefined)}
            </text>
          </g>
        ))}
        <line x1={PAD.l} x2={w - PAD.r} y1={PAD.t + ih} y2={PAD.t + ih} className="wg-baseline" />
        {xTicks.map((t) => (
          <text key={`x${t}`} x={X(t)} y={h - 5} className="wg-axis-label" textAnchor="middle">
            {timeAxis ? fmtClock(t) : String(t)}
          </text>
        ))}
        {first && first.points.length > 1 && (
          <path d={`${pathFor(first)} L${px(first, first.points[first.points.length - 1], first.points.length - 1)[0].toFixed(1)},${(PAD.t + ih).toFixed(1)} L${px(first, first.points[0], 0)[0].toFixed(1)},${(PAD.t + ih).toFixed(1)} Z`} fill={`url(#g-${gradId})`} />
        )}
        {drawable.map((s, i) => (
          <path key={s.label + i} d={pathFor(s)} fill="none" stroke={seriesColor(i)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" data-series={s.label} />
        ))}
        {thresholds.map((t, i) => {
          const y = Y(t.value);
          if (!(y >= PAD.t && y <= PAD.t + ih)) return null;
          const color = toneColor(t.tone ?? 'warning');
          return (
            <g key={`th${i}`}>
              <line x1={PAD.l} x2={w - PAD.r} y1={y} y2={y} stroke={color} strokeOpacity={0.7} strokeDasharray="5 5" />
              {t.label && (
                <text x={w - PAD.r - 4} y={y - 4} textAnchor="end" className="wg-threshold-label" fill={color}>
                  {t.label}
                </text>
              )}
            </g>
          );
        })}
        {markers.map((m, i) => {
          const t = timeAxis ? parseT(m.t) : Number(m.t);
          if (!Number.isFinite(t) || t < x0 || t > x1) return null;
          const x = X(t);
          const flip = x > w - 120;
          return (
            <g key={`mk${i}`} className="wg-marker">
              <line x1={x} x2={x} y1={PAD.t} y2={PAD.t + ih} className="wg-marker-line" />
              <text x={flip ? x - 6 : x + 6} y={PAD.t + 10} textAnchor={flip ? 'end' : 'start'} className="wg-marker-label">
                {m.label}
              </text>
            </g>
          );
        })}
        {sliding && lastPt && <circle cx={lastPt[0]} cy={lastPt[1]} r={4} fill={seriesColor(0)} className="wg-now-dot" />}
        {hover && <line x1={hover.x} x2={hover.x} y1={PAD.t} y2={PAD.t + ih} className="wg-crosshair" />}
        {hover && hover.values.map((v, i) => (v.v === undefined ? null : <circle key={i} cx={hover.x} cy={Y(v.v)} r={3.5} fill={v.color} stroke="var(--sf)" strokeWidth={2} />))}
      </svg>
      {!timeAxis && drawable.length > 0 && <div className="wg-axis-note">index axis (no timestamps)</div>}
      {hover && (
        <div className="wg-tooltip" style={{ left: hover.x > w / 2 ? undefined : hover.x + 12, right: hover.x > w / 2 ? w - hover.x + 12 : undefined }} role="status">
          <div className="wg-tooltip-time">{timeAxis ? new Date(hover.tMs).toLocaleTimeString() : `#${hover.tMs}`}</div>
          {hover.values.map((v, i) => (
            <div key={i} className="wg-tooltip-row">
              <span className="wg-tooltip-key" style={{ background: v.color }} />
              <strong>{v.v === undefined ? '—' : fmtValue(v.v, v.unit, v.decimals)}</strong>
              <span className="wg-tooltip-label">{v.label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
