// Per-type widget bodies. Everything is rendered as escaped text — the data
// contract is validated server-side and treated as untrusted display strings
// here (no dangerouslySetInnerHTML anywhere).
//
// Feature 20260904-130050 (canvas widgets v3): every body rebuilt around the
// widget catalog's contracts and the dataviz method. Color comes ONLY from the
// data's own tone or a series' index (fixed order), never from a widget's title.
import React from 'react';
import { Badge, SourceBadge } from '../ds';
import type { ChartData, CodeFindingData, GeoData, LogViewData, StatData, TableData, TimelineData } from './types';
import { codeRefLabel } from '../warroom/messageRenderers';
import { seriesColor, toneColor, toneFromLevel, toneFromValue } from './viz/palette';
import { Sparkline } from './viz/Sparkline';
import { TimeSeriesChart, fmtValue } from './viz/TimeSeriesChart';
import { WorldMap } from './viz/WorldMap';
import { BRUSH_MIN_MS } from './viz/brush';
import type { WidgetBodyProps } from './registry';

function clock(t: string | undefined, seconds = true): string {
  if (!t) return '';
  const ms = Date.parse(t);
  if (!Number.isFinite(ms)) return String(t).slice(11, 19) || String(t);
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return seconds ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
}

export function StatBody({ data }: { data: Record<string, unknown> | null }): React.ReactElement {
  const stat = data as StatData | null;
  const value = typeof stat?.value === 'number' ? stat.value : null;
  const decimals = stat?.decimals;
  const delta = typeof stat?.delta === 'number' ? stat.delta : null;
  const trend = stat?.trend ?? (delta === null ? undefined : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat');
  const tone = stat?.tone ?? 'neutral';
  const color = tone === 'neutral' ? 'var(--t1)' : toneColor(tone);
  const deltaTone = tone === 'neutral' ? (trend === 'up' ? 'danger' : trend === 'down' ? 'warning' : 'neutral') : tone === 'good' ? 'success' : tone === 'warning' || tone === 'serious' ? 'warning' : 'danger';
  const arrow = trend === 'up' ? '↑' : trend === 'down' ? '↓' : '';
  const deltaText = stat?.deltaLabel ?? (delta !== null ? `${arrow} ${Math.abs(delta).toLocaleString(undefined, { maximumFractionDigits: 1 })}` : null);
  const baselineText = stat?.baselineLabel ?? (typeof stat?.baseline === 'number' ? `baseline ${fmtValue(stat.baseline, stat.unit, decimals)}` : null);
  return (
    <div className="wg-stat">
      <div className="wg-stat-row">
        <span className="wg-stat-value" style={{ color }}>
          {value !== null ? value.toLocaleString(undefined, { maximumFractionDigits: decimals ?? (Math.abs(value) >= 100 ? 0 : 2) }) : '—'}
          {stat?.unit ? <span className="wg-stat-unit">{stat.unit}</span> : null}
        </span>
        {deltaText && (
          <Badge tone={deltaTone as 'danger' | 'warning' | 'neutral' | 'success'} small>
            {deltaText}
          </Badge>
        )}
      </div>
      {baselineText && <div className="wg-stat-baseline">{baselineText}</div>}
      {Array.isArray(stat?.spark) && stat.spark.length > 1 && <Sparkline values={stat.spark} color={tone === 'neutral' ? 'var(--t3)' : toneColor(tone)} />}
    </div>
  );
}

/** 20260921-102919 (FR-011): the next hidden set after a legend click. Pure, tested. */
export function toggleSeries(hidden: ReadonlySet<string>, labels: readonly string[], label: string, isolate: boolean): Set<string> {
  const all = new Set(labels);
  if (isolate) {
    const only = new Set(labels.filter((l) => l !== label));
    return only;
  }
  const visible = labels.filter((l) => !hidden.has(l));
  // A plain click on the sole visible series restores all (so a toggle can never
  // hide everything).
  if (visible.length === 1 && visible[0] === label) return new Set();
  const next = new Set(hidden);
  if (next.has(label)) next.delete(label);
  else next.add(label);
  if (next.size >= all.size) return new Set();
  return next;
}

export function ChartBody({ data, sliding, onBrush, onZoomOut, sharedHoverMs, onHoverChange }: WidgetBodyProps): React.ReactElement {
  const chart = data as ChartData | null;
  const series = Array.isArray(chart?.series) ? chart.series.filter((s) => Array.isArray(s.points)) : [];
  // 20260921-102919 (FR-011): series hidden by the legend, per viewer, per session.
  const [hidden, setHidden] = React.useState<Set<string>>(() => new Set());
  if (!series.length) return <div className="wg-empty">No series.</div>;
  const labels = series.map((s) => s.label);
  return (
    <div className="wg-chart">
      {series.length > 1 && (
        <div className="wg-legend" role="group" aria-label="Series (click to hide or show, shift-click to show only)">
          {series.map((s, i) => {
            const off = hidden.has(s.label);
            return (
              <button
                key={`${s.label}-${i}`}
                type="button"
                className={`wg-legend-item${off ? ' wg-legend-item--off' : ''}`}
                aria-pressed={!off}
                title={off ? `Show ${s.label}` : `Hide ${s.label} (shift-click: only ${s.label})`}
                onClick={(e) => setHidden((cur) => toggleSeries(cur, labels, s.label, e.shiftKey))}
              >
                <span className="wg-legend-swatch" style={{ background: seriesColor(i) }} />
                {s.label}
              </button>
            );
          })}
          {typeof chart?.folded === 'number' && chart.folded > 0 && <span className="wg-legend-note">{chart.folded} more folded into other</span>}
        </div>
      )}
      <div className="wg-chart-plot">
        <TimeSeriesChart
          series={series}
          thresholds={chart?.thresholds}
          markers={chart?.markers}
          window={chart?.window}
          yAxis={chart?.yAxis}
          sliding={sliding}
          onBrush={onBrush}
          onZoomOut={onZoomOut}
          hiddenSeries={hidden}
          sharedHoverMs={sharedHoverMs}
          onHoverChange={onHoverChange}
        />
      </div>
    </div>
  );
}

const TABLE_PREVIEW_ROWS = 8;

export function TableBody({ data }: { data: Record<string, unknown> | null }): React.ReactElement {
  const table = data as TableData | null;
  const columns = Array.isArray(table?.columns) ? table.columns : [];
  const allRows = Array.isArray(table?.rows) ? table.rows : [];
  const [showAll, setShowAll] = React.useState(false);
  const rows = showAll ? allRows : allRows.slice(0, TABLE_PREVIEW_ROWS);
  if (!columns.length || !allRows.length) {
    return <div className="wg-empty">{allRows.length} rows</div>;
  }
  const cellOf = (row: Record<string, unknown>, key: string): { v: string | number; tone?: string } => {
    const raw = row[key];
    if (raw && typeof raw === 'object' && 'v' in (raw as Record<string, unknown>)) {
      const c = raw as { v: string | number; tone?: string };
      return { v: c.v, tone: c.tone };
    }
    return { v: (raw as string | number) ?? '' };
  };
  const shareMax = (() => {
    const shareCols = columns.filter((c) => c.type === 'share').map((c) => c.key);
    let max = 0;
    for (const r of allRows) for (const k of shareCols) max = Math.max(max, Number(cellOf(r, k).v) || 0);
    return max > 0 ? Math.max(max, 1) : 100;
  })();
  return (
    <div className="wg-tablewrap">
      <table className="wg-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.type === 'number' || c.type === 'share' ? 'wg-num' : undefined}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const hl = table?.highlightKey ? Boolean(cellOf(row, table.highlightKey).v) : false;
            return (
              <tr key={i} className={hl ? 'wg-row--highlight' : undefined}>
                {columns.map((c) => {
                  const cell = cellOf(row, c.key);
                  if (c.type === 'status') {
                    const tone = cell.tone ?? toneFromValue(cell.v);
                    return (
                      <td key={c.key}>
                        <span className={`wg-pill wg-pill--${tone}`}>{String(cell.v)}</span>
                      </td>
                    );
                  }
                  if (c.type === 'share') {
                    const n = Number(cell.v) || 0;
                    const pct = Math.max(0, Math.min(100, (n / shareMax) * 100));
                    return (
                      <td key={c.key} className="wg-share">
                        <span className="wg-share-bar">
                          <span className="wg-share-fill" style={{ width: `${pct.toFixed(1)}%`, background: toneColor(cell.tone ?? 'critical') }} />
                        </span>
                        <span className="wg-num">{n.toLocaleString(undefined, { maximumFractionDigits: 1 })}%</span>
                      </td>
                    );
                  }
                  if (c.type === 'time') return <td key={c.key} className="wg-mono">{clock(String(cell.v))}</td>;
                  if (c.type === 'number') {
                    const n = typeof cell.v === 'number' ? cell.v : Number(cell.v);
                    return (
                      <td key={c.key} className="wg-num" style={cell.tone ? { color: toneColor(cell.tone) } : undefined}>
                        {Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: 2 }) : String(cell.v)}
                      </td>
                    );
                  }
                  return (
                    <td key={c.key} style={cell.tone ? { color: toneColor(cell.tone) } : undefined}>
                      {String(cell.v)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {allRows.length > TABLE_PREVIEW_ROWS && (
        <button type="button" className="wg-more" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'show fewer' : `show all ${allRows.length} rows`}
        </button>
      )}
    </div>
  );
}

export function LogViewBody({ data }: { data: Record<string, unknown> | null }): React.ReactElement {
  const log = data as LogViewData | null;
  const lines = Array.isArray(log?.lines) ? log.lines.slice(0, 200) : [];
  if (!lines.length) return <div className="wg-empty">—</div>;
  return (
    <div className="wg-log">
      {lines.map((l, i) => {
        const msg = String(l.message);
        // feature 027: the dual-track remediation widget uses a `## ` prefix to mark
        // a section header and a `[temporary]` tag for the fast-fix badge, so the two
        // lanes render as visibly-distinct sections. Plain log lines are unaffected.
        if (msg === '') return <div key={i} className="wg-log-gap" />;
        if (msg.startsWith('## ')) {
          const header = msg.slice(3);
          const temporary = header.includes('[temporary]');
          const label = header.replace('[temporary]', '').trim();
          return (
            <div key={i} className="wg-log-section">
              <span className="wg-log-section-label">{label}</span>
              {temporary && <span className="wg-log-badge">temporary</span>}
            </div>
          );
        }
        const tone = l.level ? toneFromLevel(l.level) : undefined;
        return (
          <div key={i} className="wg-log-line">
            {(l.t || l.level) && (
              <span className="wg-log-meta">
                {tone && <span className="wg-log-level" style={{ background: toneColor(tone) }} title={String(l.level)} />}
                {l.t && <span className="wg-log-time">{clock(l.t)}</span>}
              </span>
            )}
            <span className="wg-log-msg">{msg}</span>
          </div>
        );
      })}
      {log?.truncated && <div className="wg-truncated">…truncated</div>}
    </div>
  );
}

/**
 * Feature 20260818-202035 (US4, T025): the code-finding widget — a code
 * snippet with line numbers plus a commit-pinned permalink, reusing
 * `codeRefLabel()` (`messageRenderers.tsx`) so this widget and the existing
 * chat-message codeRef badge render identical link text for the same
 * `codeRef` — same data, two presentations. The snippet is a SNAPSHOT
 * (Clarification Q3): rendered from `data` as given, never re-fetched —
 * this component makes no network call of its own.
 */
export function CodeFindingBody({ data }: { data: Record<string, unknown> | null }): React.ReactElement {
  const finding = data as CodeFindingData | null;
  const codeRef = finding?.codeRef;
  const snippet = finding?.snippet;
  if (!codeRef || !snippet || !Array.isArray(snippet.lines) || !snippet.lines.length) {
    return <div className="wg-empty">No snippet captured for this finding.</div>;
  }
  return (
    <div className="wg-codefinding">
      <pre className="wg-codefinding-snippet">
        <code>
          {snippet.lines.map((line, i) => (
            <div key={i} className="wg-codefinding-line">
              <span className="wg-codefinding-lineno">{snippet.startLine + i}</span>
              <span className="wg-codefinding-linetext">{line}</span>
            </div>
          ))}
        </code>
      </pre>
      <a
        className="wr-mono wr-coderef-badge"
        href={codeRef.permalink}
        target="_blank"
        rel="noopener noreferrer"
        title={`${codeRef.owner}/${codeRef.repo} @ ${codeRef.ref.slice(0, 12)}`}
      >
        <SourceBadge sourceId="github" /> {codeRefLabel(codeRef as Parameters<typeof codeRefLabel>[0])}
      </a>
    </div>
  );
}

const KIND_TONE: Record<string, string> = { deploy: 'serious', alarm: 'critical', config: 'warning', flag: 'neutral', rollback: 'good' };

/** A timeline row's time in ms, or null for a bare index / unparseable `t` (never brushable). */
export function rowTimeMs(t: unknown): number | null {
  const s = String(t ?? '');
  if (/^\d{1,6}$/.test(s)) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

/** 20260921-102919: the [min, max] over a band of rows (provider order may be unsorted). */
export function bandRange(times: readonly (number | null)[], a: number, b: number): { fromMs: number; toMs: number } | null {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const inBand = times.slice(lo, hi + 1).filter((t): t is number => t !== null);
  if (!inBand.length) return null;
  return { fromMs: Math.min(...inBand), toMs: Math.max(...inBand) };
}

export function TimelineBody({ data, onBrush, onZoomOut }: WidgetBodyProps): React.ReactElement {
  const tl = data as TimelineData | null;
  const events = Array.isArray(tl?.events) ? tl.events.slice(0, 50) : [];
  // 20260921-102919: a band selection over rows with a real time (pointer or keyboard).
  const times = events.map((e) => rowTimeMs(e.t));
  const brushable = Boolean(onBrush) && times.some((t) => t !== null);
  const [band, setBand] = React.useState<{ a: number; b: number } | null>(null);
  const bandRef = React.useRef<{ a: number; b: number } | null>(null);
  const [cursor, setCursor] = React.useState<number>(0);
  const rowAt = (el: EventTarget | null): number | null => {
    const row = (el as HTMLElement | null)?.closest?.('[data-row]') as HTMLElement | null;
    const n = row ? Number(row.dataset.row) : NaN;
    return Number.isFinite(n) ? n : null;
  };
  const commit = (sel: { a: number; b: number } | null): void => {
    if (!sel || !onBrush) return;
    const range = bandRange(times, sel.a, sel.b);
    if (range && range.toMs - range.fromMs >= BRUSH_MIN_MS) onBrush(range);
  };
  if (!events.length) return <div className="wg-empty">—</div>;
  const selLo = band ? Math.min(band.a, band.b) : -1;
  const selHi = band ? Math.max(band.a, band.b) : -1;
  return (
    <div
      className={`wg-timeline${brushable ? ' wg-timeline--brushable' : ''}`}
      tabIndex={brushable ? 0 : undefined}
      role={brushable ? 'group' : undefined}
      aria-label={brushable ? 'Event timeline. Drag across rows or use Shift+Up/Down to select a span, Enter to zoom, Escape to zoom out.' : undefined}
      data-brushable={brushable ? 'true' : undefined}
      onPointerDown={(e) => {
        if (!brushable || e.button !== 0) return;
        const r = rowAt(e.target);
        if (r === null) return;
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        bandRef.current = { a: r, b: r };
        setBand(bandRef.current);
      }}
      onPointerMove={(e) => {
        if (!bandRef.current) return;
        const r = rowAt(document.elementFromPoint?.(e.clientX, e.clientY) ?? null);
        if (r === null) return;
        bandRef.current = { a: bandRef.current.a, b: r };
        setBand(bandRef.current);
      }}
      onPointerUp={(e) => {
        const sel = bandRef.current;
        bandRef.current = null;
        setBand(null);
        (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
        if (sel && sel.a !== sel.b) commit(sel);
      }}
      onKeyDown={(e) => {
        if (!brushable) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          if (band) setBand(null);
          else onZoomOut?.();
        } else if (e.key === 'Enter' && band) {
          e.preventDefault();
          commit(band);
          setBand(null);
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const next = Math.min(events.length - 1, Math.max(0, cursor + (e.key === 'ArrowDown' ? 1 : -1)));
          setCursor(next);
          if (e.shiftKey) setBand((cur) => ({ a: cur?.a ?? cursor, b: next }));
          else setBand(null);
        }
      }}
    >
      {events.map((e, i) => {
        const correlated = e.correlated === true || (typeof e.correlated === 'number' && e.correlated > 0);
        const kind = e.kind ? String(e.kind) : undefined;
        const tone = e.tone ?? (kind ? KIND_TONE[kind.toLowerCase()] : undefined) ?? 'neutral';
        const selected = i >= selLo && i <= selHi;
        return (
          <div
            key={i}
            data-row={i}
            data-t={times[i] ?? undefined}
            aria-current={brushable && i === cursor ? 'true' : undefined}
            className={`wg-timeline-row${correlated ? ' wg-timeline-row--correlated' : ''}${selected ? ' wg-timeline-row--sel' : ''}`}
          >
            <span className="wg-timeline-time">{clock(String(e.t), false) || String(e.t)}</span>
            {kind && (
              <span className={`wg-kind wg-kind--${tone}`}>{kind.toUpperCase()}</span>
            )}
            <span className="wg-timeline-label" title={e.detail ? String(e.detail) : undefined}>
              {String(e.label)}
            </span>
            {correlated && (
              <span className="wg-pill wg-pill--critical wg-timeline-corr">
                correlated{typeof e.correlated === 'number' ? ` · ${e.correlated.toFixed(2)}` : ''}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function GeoBody({ data }: { data: Record<string, unknown> | null }): React.ReactElement {
  const geo = data as GeoData | null;
  if (!geo || !Array.isArray(geo.points) || !geo.points.length) return <div className="wg-empty">No places to show.</div>;
  return <WorldMap data={geo} />;
}
