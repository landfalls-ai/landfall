// Per-type widget bodies. Everything is rendered as escaped text — the data
// contract is validated server-side and treated as untrusted display strings
// here (no dangerouslySetInnerHTML anywhere).
//
// Feature 20260904-130050 (canvas widgets v3): every body rebuilt around the
// widget catalog's contracts and the dataviz method. Color comes ONLY from the
// data's own tone or a series' index (fixed order), never from a widget's title.
import React from 'react';
import { Badge, EntityChip, SourceBadge } from '../ds';
import type { AuditActor, AuditEvent, ChartData, CodeFindingData, EventsData, GeoData, GraphData, LogViewData, StatData, TableData, TimelineData } from './types';
import { codeRefLabel } from '../warroom/messageRenderers';
import type { Tone } from '@landfall/widget-catalog';
import { seriesColor, toneColor, toneFromLevel, toneFromValue } from './viz/palette';
import { Sparkline } from './viz/Sparkline';
import { TimeSeriesChart, fmtValue } from './viz/TimeSeriesChart';
import { WorldMap } from './viz/WorldMap';
import { useMeasure } from './viz/useMeasure';
import { useScrollFade } from './useScrollFade';
import { GRAPH_FALLBACK_WIDTH, layoutGraph } from './viz/graphLayout';
import { DENSITY_CHART_HEIGHT, DENSITY_GRAPH_HEIGHT } from '../warroom/state/canvasDensity';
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

export function ChartBody({ data, sliding, onBrush, onZoomOut, sharedHoverMs, onHoverChange, compact }: WidgetBodyProps): React.ReactElement {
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
          height={compact ? DENSITY_CHART_HEIGHT.compact : DENSITY_CHART_HEIGHT.comfortable}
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
  // T040: capped at min(40vh, 320px); the bottom edge fades while there is more to scroll to.
  const fade = useScrollFade<HTMLDivElement>();
  if (!lines.length) return <div className="wg-empty">—</div>;
  return (
    <div className="wg-log" ref={fade.ref} onScroll={fade.onScroll} data-scrollable={fade.scrollable ? 'true' : 'false'} data-at-end={fade.atEnd ? 'true' : 'false'}>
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
        // T040: a line with neither a time nor a level is a sentence (the status and
        // remediation cards, a finding), set in the UI font. A line that carries either is
        // log data, which stays monospace.
        const prose = !l.t && !l.level;
        return (
          <div key={i} className={`wg-log-line${prose ? ' wg-log-line--prose' : ''}`}>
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

// ---- events (audit trail) --------------------------------------------------
// Feature 20260921-140000. The reason this is not `logView` is that the actor and
// the target are VALUES: the body groups by actor and links a target to its resource
// page, neither of which is possible over a line of text.

const OUTCOME_TONE: Record<string, Tone> = { success: 'good', failure: 'critical', denied: 'serious', unknown: 'neutral' };

/**
 * Actors that appear exactly ONCE in this payload. Derived, never asserted by the
 * producer: the card can see what is in front of it and nothing more, so it says
 * "only appearance in this window" rather than making a claim about the actor's
 * history that a single payload cannot support. (The first draft of the data model
 * had the producer send a `firstSeenActors` list; the design review pointed out that
 * this is the same defect the model had already ruled against elsewhere.)
 */
export function actorsAppearingOnce(events: readonly AuditEvent[]): Set<string> {
  const counts = new Map<string, number>();
  for (const e of events) counts.set(e.actor.id, (counts.get(e.actor.id) ?? 0) + 1);
  return new Set([...counts.entries()].filter(([, n]) => n === 1).map(([id]) => id));
}

/** Events grouped by actor, most active first, ties by actor id so it is stable. */
export function groupByActor(events: readonly AuditEvent[]): Array<{ actor: AuditActor; events: AuditEvent[] }> {
  const groups = new Map<string, { actor: AuditActor; events: AuditEvent[] }>();
  for (const e of events) {
    const g = groups.get(e.actor.id);
    if (g) g.events.push(e);
    else groups.set(e.actor.id, { actor: e.actor, events: [e] });
  }
  return [...groups.values()].sort((a, b) => b.events.length - a.events.length || (a.actor.id < b.actor.id ? -1 : 1));
}

function ActorLabel({ actor }: { actor: AuditActor }): React.ReactElement {
  return (
    <span className="wg-ev-actor" title={actor.label ? `${actor.label} (${actor.id})` : actor.id}>
      <span className="wg-ev-actor-kind">{actor.kind}</span>
      {actor.label ?? actor.id}
    </span>
  );
}

function EventRow({ e, once, slug, onEntityHover }: { e: AuditEvent; once: boolean; slug?: string; onEntityHover?: (key: string | null) => void }): React.ReactElement {
  const tone = OUTCOME_TONE[e.outcome ?? 'unknown'] ?? 'neutral';
  return (
    <li className="wg-ev-row" data-outcome={e.outcome ?? 'unknown'}>
      <span className="wg-ev-t">{clock(e.t)}</span>
      <ActorLabel actor={e.actor} />
      <span className="wg-ev-action">{e.action}</span>
      {e.target ? (
        <EntityChip entity={e.target} slug={slug} onHoverChange={onEntityHover} className="wg-ev-target" />
      ) : (
        <span className="wg-ev-target wg-ev-notarget">no target recorded</span>
      )}
      <span className="wg-ev-outcome" style={{ color: toneColor(tone) }}>
        {e.outcome ?? 'unknown'}
        {e.errorCode ? ` · ${e.errorCode}` : ''}
      </span>
      {once ? (
        <span className="wg-ev-once" title="This actor appears only once in the events on this card. That is not a claim about the actor's history.">
          only appearance in this window
        </span>
      ) : null}
      {e.sourceIp ? <span className="wg-ev-ip">{e.sourceIp}</span> : null}
    </li>
  );
}

export function EventsBody({ data, slug, onEntityHover }: WidgetBodyProps): React.ReactElement {
  const d = data as EventsData | null;
  const events = Array.isArray(d?.events) ? d.events : [];
  const [grouped, setGrouped] = React.useState(false);
  const once = React.useMemo(() => actorsAppearingOnce(events), [events]);
  // "no events in this window" rather than "no data": the read SUCCEEDED and the
  // honest answer is that nothing happened.
  if (!events.length) return <div className="wg-empty">no events in this window</div>;
  const groups = grouped ? groupByActor(events) : [];
  return (
    <div className="wg-events">
      <div className="wg-ev-head">
        <button type="button" className="wg-ev-group" aria-pressed={grouped} onClick={() => setGrouped((g) => !g)}>
          {grouped ? 'Ungroup' : 'Group by actor'}
        </button>
        <span className="wg-ev-count">
          {events.length} event{events.length === 1 ? '' : 's'}
          {d?.truncated ? ' (truncated)' : ''}
        </span>
      </div>
      {grouped ? (
        <ul className="wg-ev-groups">
          {groups.map((g) => (
            <li key={g.actor.id}>
              <div className="wg-ev-grouphead">
                <ActorLabel actor={g.actor} />
                <span className="wg-ev-count">
                  {g.events.length} event{g.events.length === 1 ? '' : 's'}
                </span>
              </div>
              <ul className="wg-ev-list">
                {g.events.map((e, i) => (
                  <EventRow key={`${e.t}-${i}`} e={e} once={false} slug={slug} onEntityHover={onEntityHover} />
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="wg-ev-list">
          {events.map((e, i) => (
            <EventRow key={`${e.t}-${i}`} e={e} once={once.has(e.actor.id)} slug={slug} onEntityHover={onEntityHover} />
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- graph (topology) ------------------------------------------------------
// Hand-written SVG over `layoutGraph`, which is pure arithmetic. An inferred link is
// drawn dashed and dimmed, and the card says what that means: the architecture map is
// extracted by a model from uploaded documents, and a responder reading this during an
// incident has to be able to tell a guess from something a person confirmed.

const TRUST_LABEL: Record<string, string> = {
  confirmed: 'confirmed by a person',
  established: 'seen repeatedly, not confirmed',
  inferred: 'inferred from documents',
};

export function GraphBody({ data, slug, onEntityHover, compact }: WidgetBodyProps): React.ReactElement {
  const d = data as GraphData | null;
  const [ref, measured] = useMeasure<HTMLDivElement>(GRAPH_FALLBACK_WIDTH);
  const width = Math.max(240, measured);
  // 20260921-180000: the chart's height has always been a prop; this one was a
  // constant, so it is the change density actually required here.
  const height = compact ? DENSITY_GRAPH_HEIGHT.compact : DENSITY_GRAPH_HEIGHT.comfortable;
  const nodes = Array.isArray(d?.nodes) ? d.nodes : [];
  // Measurement only supplies the WIDTH; the layout itself is a pure function of it,
  // so an unmeasured card draws a correct picture at the fallback width rather than
  // an empty one, and a string-rendered test gets the same answer as a browser.
  const layout = React.useMemo(() => layoutGraph(d ?? { nodes: [], edges: [] }, width, height), [d, width]);
  if (!nodes.length) return <div className="wg-empty">nothing connected to show</div>;
  const anyInferred = layout.nodes.some((p) => p.node.trust === 'inferred') || layout.edges.some((e) => e.edge.trust === 'inferred');
  return (
    <div className="wg-graph" ref={ref}>
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Topology: ${layout.nodes.length} resources and ${layout.edges.length} links.`}
      >
        <g>
          {layout.edges.map((e, i) => {
            const inferred = e.edge.trust === 'inferred';
            return (
              <line
                key={`${e.edge.from}-${e.edge.to}-${i}`}
                x1={e.x1}
                y1={e.y1}
                x2={e.x2}
                y2={e.y2}
                stroke={toneColor(e.edge.tone ?? 'neutral')}
                strokeWidth={inferred ? 1 : 1.75}
                strokeDasharray={inferred ? '4 3' : undefined}
                strokeOpacity={inferred ? 0.45 : 0.8}
                data-trust={e.edge.trust ?? 'confirmed'}
              />
            );
          })}
        </g>
        <g>
          {layout.nodes.map((p) => (
            <circle
              key={p.node.id}
              cx={p.x}
              cy={p.y}
              r={d?.focus === p.node.id ? 9 : 6}
              fill={toneColor(p.node.tone ?? 'neutral')}
              stroke={p.node.trust === 'inferred' ? toneColor('neutral') : 'none'}
              strokeDasharray={p.node.trust === 'inferred' ? '2 2' : undefined}
              data-node={p.node.id}
            />
          ))}
        </g>
      </svg>
      <ul className="wg-graph-legend">
        {layout.nodes.map((p) => (
          <li key={p.node.id} className="wg-graph-item">
            {p.node.entity ? (
              <EntityChip entity={p.node.entity} slug={slug} onHoverChange={onEntityHover} />
            ) : (
              <span className="wg-graph-plain">
                {p.node.kind ? <span className="wg-graph-kind">{p.node.kind}</span> : null}
                {p.node.label}
              </span>
            )}
            {p.node.trust && p.node.trust !== 'confirmed' ? <span className="wg-graph-trust">{TRUST_LABEL[p.node.trust]}</span> : null}
          </li>
        ))}
      </ul>
      {/* A producer's own legend wins; the built-in sentence is the fallback when a
          payload has inferred links and says nothing about them itself. Rendering both
          printed the same sentence twice, because the topology builder sets exactly
          this legend (caught by the end-to-end test, not by review). */}
      {d?.legend ? (
        <p className="wg-graph-note">{d.legend}</p>
      ) : anyInferred ? (
        <p className="wg-graph-note">Dashed links were inferred from architecture documents and have not been confirmed by anyone.</p>
      ) : null}
      {layout.omitted > 0 ? <p className="wg-graph-note">{layout.omitted} more not shown. Open the architecture map to see all of them.</p> : null}
    </div>
  );
}
