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

export function ChartBody({ data, sliding }: { data: Record<string, unknown> | null; sliding?: boolean }): React.ReactElement {
  const chart = data as ChartData | null;
  const series = Array.isArray(chart?.series) ? chart.series.filter((s) => Array.isArray(s.points)) : [];
  if (!series.length) return <div className="wg-empty">No series.</div>;
  return (
    <div className="wg-chart">
      {series.length > 1 && (
        <div className="wg-legend">
          {series.map((s, i) => (
            <span key={`${s.label}-${i}`} className="wg-legend-item">
              <span className="wg-legend-swatch" style={{ background: seriesColor(i) }} />
              {s.label}
            </span>
          ))}
          {typeof chart?.folded === 'number' && chart.folded > 0 && <span className="wg-legend-note">{chart.folded} more folded into other</span>}
        </div>
      )}
      <div className="wg-chart-plot">
        <TimeSeriesChart series={series} thresholds={chart?.thresholds} markers={chart?.markers} window={chart?.window} yAxis={chart?.yAxis} sliding={sliding} />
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

export function TimelineBody({ data }: { data: Record<string, unknown> | null }): React.ReactElement {
  const tl = data as TimelineData | null;
  const events = Array.isArray(tl?.events) ? tl.events.slice(0, 50) : [];
  if (!events.length) return <div className="wg-empty">—</div>;
  return (
    <div className="wg-timeline">
      {events.map((e, i) => {
        const correlated = e.correlated === true || (typeof e.correlated === 'number' && e.correlated > 0);
        const kind = e.kind ? String(e.kind) : undefined;
        const tone = e.tone ?? (kind ? KIND_TONE[kind.toLowerCase()] : undefined) ?? 'neutral';
        return (
          <div key={i} className={`wg-timeline-row${correlated ? ' wg-timeline-row--correlated' : ''}`}>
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
