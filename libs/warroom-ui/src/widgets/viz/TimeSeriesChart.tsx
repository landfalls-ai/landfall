// TimeSeriesChart — feature 20260904-130050 (FR-003). The canvas time-series
// chart, hand-rolled SVG per the dataviz method (research.md R1): a real clock
// axis, recessive gridlines, a gradient area under the first series, 2px round
// lines in FIXED-ORDER series colors, labeled dashed thresholds and markers, a
// pulsing "now" dot on a sliding window, and a crosshair + tooltip that lists
// EVERY series at the nearest timestamp. Renders to static markup with no
// pointer state (no window/document access at render time).
//
// Feature 20260921-102919 (brush to zoom): drag (pointer capture) or
// Shift+Arrow keys select a span; on release / Enter the span is clamped to
// the axis and to now and handed to `onBrush` when it meets the 6px / 30s rule.
// Series colours are by ORIGINAL index so hiding one (the legend toggle) never
// recolours the rest; the y-domain follows the visible series. A shared hover
// (`sharedHoverMs`) draws the crosshair at another chart's time; the owning
// chart publishes its own hover at most once per animation frame.
import React from 'react';
import type { ChartData, ChartSeries } from '@landfall/widget-catalog';
import { seriesColor, toneColor } from './palette';
import { describeSeries } from './describe';
import { useMeasure } from './useMeasure';
import { clampRange, keyboardStep, meetsBrushRule, orderRange } from './brush';

export interface TimeSeriesChartProps {
  series: ChartSeries[];
  thresholds?: ChartData['thresholds'];
  markers?: ChartData['markers'];
  window?: ChartData['window'];
  yAxis?: ChartData['yAxis'];
  height?: number;
  /** The window ends at "now" and slides on refresh: pulse the last point. */
  sliding?: boolean;
  /** 20260921-102919: a span was selected (already clamped and rule-checked). Absent ⇒ not brushable. */
  onBrush?: (range: { fromMs: number; toMs: number }) => void;
  /** 20260921-102919: Escape with no selection in progress. */
  onZoomOut?: () => void;
  /** 20260921-102919: series labels hidden by the legend; colours stay by original index. */
  hiddenSeries?: ReadonlySet<string>;
  /** 20260921-102919: another chart's hovered time (ms) to mirror; null clears. */
  sharedHoverMs?: number | null;
  /** 20260921-102919: this chart's hovered time, published for the others. */
  onHoverChange?: (ms: number | null) => void;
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

/** A series with its ORIGINAL index (colour), after the empty/NaN and hidden filters. */
interface Drawable {
  s: ChartSeries;
  idx: number;
}

/** The visible series, colour-stable: pairs each with its original index first, then filters. */
export function visibleSeries(series: ChartSeries[], hidden?: ReadonlySet<string>): Drawable[] {
  return series
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => s.points.length > 0 && s.points.every((p) => Number.isFinite(p.v)))
    .filter(({ s }) => !hidden?.has(s.label));
}

export function TimeSeriesChart({
  series,
  thresholds = [],
  markers = [],
  window,
  yAxis,
  height = 220,
  sliding,
  onBrush,
  onZoomOut,
  hiddenSeries,
  sharedHoverMs = null,
  onHoverChange,
}: TimeSeriesChartProps): React.ReactElement {
  const [ref, width] = useMeasure<HTMLDivElement>(600);
  const gradId = React.useId().replace(/:/g, '');
  const [hover, setHover] = React.useState<Hover | null>(null);
  // 20260921-102919: a drag in progress (x positions) and a keyboard crosshair/selection (times).
  const [drag, setDrag] = React.useState<{ x0: number; x1: number } | null>(null);
  const dragRef = React.useRef<{ x0: number; x1: number } | null>(null);
  const [kbMs, setKbMs] = React.useState<number | null>(null);
  const [kbSel, setKbSel] = React.useState<{ fromMs: number; toMs: number } | null>(null);
  const rafRef = React.useRef<number | null>(null);
  const drawable = visibleSeries(series, hiddenSeries);
  const timeAxis = isTimeAxis(series.filter((s) => s.points.length > 0));
  const brushable = timeAxis && Boolean(onBrush);
  // 20260921-180000: what this chart says to somebody who cannot see it. Pure, and
  // tested in `describe.test.ts` rather than only through a rendered snapshot.
  // 20260921-180000: on a brushable chart the INSTRUCTIONS stay the accessible name,
  // because they are what lets somebody operate the brush without a mouse. This summary
  // is the <desc>, which maps to the accessible DESCRIPTION, so neither displaces the
  // other. A non-brushable chart has no instructions to protect and takes it as a name.
  // The VISIBLE series, not every series: the legend lets a viewer hide one, and a
  // description that still named it would tell somebody using a screen reader about a
  // line nobody can see.
  const summary = React.useMemo(() => describeSeries(drawable.map((d) => d.s), yAxis?.unit), [drawable, yAxis?.unit]);

  const w = Math.max(120, width);
  const h = height;
  const iw = w - PAD.l - PAD.r;
  const ih = h - PAD.t - PAD.b;

  if (!drawable.length) {
    return (
      <div ref={ref} className="wg-tschart wg-tschart--empty" style={{ height: h }}>
        <div className="wg-empty">{series.length && hiddenSeries?.size ? 'Every series is hidden.' : 'No points in this window.'}</div>
      </div>
    );
  }

  // x domain
  let x0: number;
  let x1: number;
  if (timeAxis) {
    const all = drawable.flatMap(({ s }) => s.points.map((p) => parseT(p.t)));
    const wf = window ? parseT(window.from) : NaN;
    const wt = window ? parseT(window.to) : NaN;
    x0 = Number.isFinite(wf) ? wf : Math.min(...all);
    x1 = Number.isFinite(wt) ? wt : Math.max(...all);
    if (!(x1 > x0)) x1 = x0 + 60e3;
  } else {
    x0 = 0;
    x1 = Math.max(1, ...drawable.map(({ s }) => s.points.length - 1));
  }
  // y domain: from 0 (or the data minimum when negative) to the data/threshold maximum, padded
  const ys = drawable.flatMap(({ s }) => s.points.map((p) => p.v)).concat(thresholds.map((t) => t.value));
  const dataMin = ys.length ? Math.min(...ys) : 0;
  const dataMax = ys.length ? Math.max(...ys) : 1;
  const y0 = yAxis?.min ?? Math.min(0, dataMin);
  let y1 = yAxis?.max ?? (dataMax > y0 ? dataMax + (dataMax - y0) * 0.12 : y0 + 1);
  if (!(y1 > y0)) y1 = y0 + 1; // a declared or degenerate domain never divides by zero

  const X = (t: number): number => PAD.l + ((t - x0) / (x1 - x0)) * iw;
  const T = (x: number): number => x0 + ((x - PAD.l) / iw) * (x1 - x0);
  const Y = (v: number): number => PAD.t + ih - ((v - y0) / (y1 - y0)) * ih;
  const px = (s: ChartSeries, p: { t: string; v: number }, i: number): [number, number] => [X(timeAxis ? parseT(p.t) : i), Y(p.v)];

  const pathFor = (s: ChartSeries): string => s.points.map((p, i) => {
    const [x, y] = px(s, p, i);
    return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

  const yTicks = niceTicks(y0, y1, 3).filter((v) => v >= y0 && v <= y1);
  const xTicks = timeAxis ? timeTicks(x0, x1) : niceTicks(x0, x1, 4);
  const unit = drawable[0]?.s.unit ?? yAxis?.unit;

  /** The hover for a time: nearest timestamp across every visible series. */
  const hoverAt = (t: number): Hover | null => {
    let best: number | null = null;
    for (const { s } of drawable) {
      for (let i = 0; i < s.points.length; i++) {
        const pt = timeAxis ? parseT(s.points[i].t) : i;
        if (best === null || Math.abs(pt - t) < Math.abs(best - t)) best = pt;
      }
    }
    if (best === null) return null;
    const values = drawable.map(({ s, idx }) => {
      const hit = s.points.find((p, j) => (timeAxis ? parseT(p.t) : j) === best);
      return { label: s.label, v: hit?.v, color: seriesColor(idx), unit: s.unit, decimals: s.decimals };
    });
    return { x: X(best), tMs: best, values };
  };

  const publishHover = (ms: number | null): void => {
    if (!onHoverChange || !timeAxis) return;
    if (typeof requestAnimationFrame !== 'function') {
      onHoverChange(ms);
      return;
    }
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      onHoverChange(ms);
    });
  };

  const localX = (e: React.PointerEvent<SVGSVGElement>): number => e.clientX - e.currentTarget.getBoundingClientRect().left;

  const onMove = (e: React.PointerEvent<SVGSVGElement>): void => {
    const mx = localX(e);
    if (dragRef.current) {
      const next = { x0: dragRef.current.x0, x1: Math.min(Math.max(mx, PAD.l), PAD.l + iw) };
      dragRef.current = next;
      setDrag(next);
      setHover(null); // no tooltip while selecting: the range label is the only text moving
      return;
    }
    const t = T(mx);
    setHover(hoverAt(t));
    publishHover(timeAxis ? t : null);
  };
  const onLeave = (): void => {
    setHover(null);
    publishHover(null);
  };
  const onDown = (e: React.PointerEvent<SVGSVGElement>): void => {
    if (!brushable || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const mx = Math.min(Math.max(localX(e), PAD.l), PAD.l + iw);
    dragRef.current = { x0: mx, x1: mx };
    setDrag(dragRef.current);
    setKbSel(null);
  };
  const finishDrag = (e: React.PointerEvent<SVGSVGElement>): void => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    if (!d || !onBrush) return;
    const range = clampRange(orderRange(T(d.x0), T(d.x1)), { x0Ms: x0, x1Ms: x1 }, Date.now());
    if (meetsBrushRule(Math.abs(d.x1 - d.x0), range.toMs - range.fromMs)) onBrush(range);
  };

  const onKey = (e: React.KeyboardEvent<SVGSVGElement>): void => {
    if (!brushable) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (kbSel || kbMs !== null) {
        setKbSel(null);
        setKbMs(null);
      } else {
        onZoomOut?.();
      }
      return;
    }
    if (e.key === 'Enter') {
      if (!kbSel) return;
      e.preventDefault();
      const range = clampRange(kbSel, { x0Ms: x0, x1Ms: x1 }, Date.now());
      if (meetsBrushRule(Math.abs(X(range.toMs) - X(range.fromMs)), range.toMs - range.fromMs)) onBrush?.(range);
      setKbSel(null);
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      const next = keyboardStep(xTicks, kbMs, dir, { x0Ms: x0, x1Ms: x1 });
      setKbMs(next);
      if (e.shiftKey) {
        const anchor = kbSel ? (dir === 1 ? kbSel.fromMs : kbSel.toMs) : (kbMs ?? next);
        setKbSel(orderRange(anchor, next));
      } else {
        setKbSel(null);
      }
      setHover(hoverAt(next));
    }
  };

  const first = drawable[0];
  const lastPt = first && first.s.points.length ? px(first.s, first.s.points[first.s.points.length - 1], first.s.points.length - 1) : null;
  // The crosshair another chart asked for: only when inside this axis.
  const mirrored = !hover && timeAxis && sharedHoverMs !== null && sharedHoverMs >= x0 && sharedHoverMs <= x1 ? hoverAt(sharedHoverMs) : null;
  const shown = hover ?? mirrored;
  const sel = drag ? { xa: Math.min(drag.x0, drag.x1), xb: Math.max(drag.x0, drag.x1) } : kbSel ? { xa: X(kbSel.fromMs), xb: X(kbSel.toMs) } : null;

  return (
    <div ref={ref} className="wg-tschart" style={{ height: h }}>
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        role={brushable ? 'group' : 'img'}
        aria-label={brushable ? 'Time series chart. Drag or use Shift+Arrow keys to select a range, Enter to zoom, Escape to zoom out.' : summary}
        tabIndex={brushable ? 0 : undefined}
        data-brushable={timeAxis ? String(brushable) : undefined}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        onPointerDown={onDown}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={onKey}
        style={{ display: 'block', touchAction: brushable ? 'none' : undefined }}
      >
        {/* The accessible DESCRIPTION. An SVG <desc> needs no generated id, unlike an
            aria-describedby, and leaves the brush instructions as the name. */}
        <desc>{summary}</desc>
        <defs>
          <linearGradient id={`g-${gradId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={seriesColor(first.idx)} stopOpacity={0.25} />
            <stop offset="1" stopColor={seriesColor(first.idx)} stopOpacity={0} />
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
        {first.s.points.length > 1 && (
          <path d={`${pathFor(first.s)} L${px(first.s, first.s.points[first.s.points.length - 1], first.s.points.length - 1)[0].toFixed(1)},${(PAD.t + ih).toFixed(1)} L${px(first.s, first.s.points[0], 0)[0].toFixed(1)},${(PAD.t + ih).toFixed(1)} Z`} fill={`url(#g-${gradId})`} />
        )}
        {drawable.map(({ s, idx }) => (
          <path key={s.label + idx} d={pathFor(s)} fill="none" stroke={seriesColor(idx)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" data-series={s.label} />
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
        {sliding && lastPt && <circle cx={lastPt[0]} cy={lastPt[1]} r={4} fill={seriesColor(first.idx)} className="wg-now-dot" />}
        {sel && (
          <g className="wg-brush-g">
            <rect x={sel.xa} y={PAD.t} width={Math.max(0, sel.xb - sel.xa)} height={ih} className="wg-brush" />
            <text x={(sel.xa + sel.xb) / 2} y={PAD.t - 2} textAnchor="middle" className="wg-brush-label">
              {fmtClock(T(sel.xa))} → {fmtClock(T(sel.xb))}
            </text>
          </g>
        )}
        {kbMs !== null && !sel && <line x1={X(kbMs)} x2={X(kbMs)} y1={PAD.t} y2={PAD.t + ih} className="wg-crosshair wg-crosshair--kb" />}
        {shown && <line x1={shown.x} x2={shown.x} y1={PAD.t} y2={PAD.t + ih} className={`wg-crosshair${mirrored ? ' wg-crosshair--shared' : ''}`} />}
        {shown && shown.values.map((v, i) => (v.v === undefined ? null : <circle key={i} cx={shown.x} cy={Y(v.v)} r={3.5} fill={v.color} stroke="var(--sf)" strokeWidth={2} />))}
      </svg>
      {!timeAxis && drawable.length > 0 && <div className="wg-axis-note">index axis (no timestamps)</div>}
      {shown && (
        <div className="wg-tooltip" style={{ left: shown.x > w / 2 ? undefined : shown.x + 12, right: shown.x > w / 2 ? w - shown.x + 12 : undefined }} role="status">
          <div className="wg-tooltip-time">{timeAxis ? new Date(shown.tMs).toLocaleTimeString() : `#${shown.tMs}`}</div>
          {shown.values.map((v, i) => (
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
