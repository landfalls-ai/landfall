// Per-type widget bodies. Everything is rendered as escaped text — the data
// contract is validated server-side and treated as untrusted display strings
// here (no dangerouslySetInnerHTML anywhere).
import React from 'react';
import { Badge, SourceBadge } from '../ds';
import { Sparkline, type SparkSeries } from './Sparkline';
import type { ChartData, CodeFindingData, LogViewData, StatData, TableData, TimelineData } from './types';
import { codeRefLabel } from '../features/warroom/messageRenderers';

/** Muted series palette for secondary chart lines. */
const SECONDARY = 'var(--t3)';

export function chartSeries(data: Record<string, unknown> | null, primaryColor: string): SparkSeries[] {
  const series = (data as ChartData | null)?.series;
  if (!Array.isArray(series)) return [];
  return series.slice(0, 3).map((s, i) => ({
    values: Array.isArray(s.points) ? s.points.map((pt) => Number(pt.v)) : [],
    color: i === 0 ? primaryColor : SECONDARY,
    dashed: i === 2,
  }));
}

export function StatBody({
  data,
  color,
}: {
  data: Record<string, unknown> | null;
  color: string;
}): React.ReactElement {
  const stat = data as StatData | null;
  const value = typeof stat?.value === 'number' ? stat.value : null;
  const decimals = stat?.decimals ?? 2;
  const delta = typeof stat?.delta === 'number' ? stat.delta : null;
  const trend = stat?.trend;
  const deltaTone = trend === 'up' ? 'danger' : trend === 'down' ? 'warning' : 'neutral';
  const arrow = trend === 'up' ? '↑' : trend === 'down' ? '↓' : '';
  return (
    <div className="wg-stat">
      <span className="wg-stat-value" style={{ color }}>
        {value !== null ? value.toLocaleString(undefined, { maximumFractionDigits: decimals }) : '—'}
        {stat?.unit ? <span className="wg-stat-unit">{stat.unit}</span> : null}
      </span>
      {delta !== null && (
        <Badge tone={deltaTone} small>
          {arrow} {Math.abs(delta).toLocaleString(undefined, { maximumFractionDigits: 1 })}
        </Badge>
      )}
    </div>
  );
}

export function ChartBody({
  data,
  color,
}: {
  data: Record<string, unknown> | null;
  color: string;
}): React.ReactElement {
  const series = chartSeries(data, color);
  const labels = ((data as ChartData | null)?.series ?? []).slice(0, 3).map((s) => s.label);
  return (
    <div className="wg-chart">
      {labels.length > 1 && (
        <div className="wg-legend">
          {labels.map((label, i) => (
            <span key={i} className="wg-legend-item">
              <span
                className="wg-legend-swatch"
                style={{ background: i === 0 ? color : SECONDARY }}
              />
              {label}
            </span>
          ))}
        </div>
      )}
      <div className="wg-chart-plot">
        <Sparkline series={series} />
      </div>
    </div>
  );
}

export function TableBody({ data }: { data: Record<string, unknown> | null }): React.ReactElement {
  const table = data as TableData | null;
  const columns = Array.isArray(table?.columns) ? table.columns : [];
  const rows = Array.isArray(table?.rows) ? table.rows.slice(0, 8) : [];
  if (!columns.length || !rows.length) {
    return <div className="wg-empty">{rows.length} rows</div>;
  }
  return (
    <div className="wg-tablewrap">
      <table className="wg-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td key={c.key} className={c.type === 'number' ? 'wg-num' : undefined}>
                  {String(row[c.key] ?? '')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {(table?.rows.length ?? 0) > rows.length && (
        <div className="wg-truncated">+{(table?.rows.length ?? 0) - rows.length} more rows</div>
      )}
    </div>
  );
}

export function LogViewBody({ data }: { data: Record<string, unknown> | null }): React.ReactElement {
  const log = data as LogViewData | null;
  const lines = Array.isArray(log?.lines) ? log.lines.slice(0, 20) : [];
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
        return (
          <div key={i} className="wg-log-line">
            {msg}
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
        <SourceBadge sourceId="github" /> {codeRefLabel(codeRef)}
      </a>
    </div>
  );
}

export function TimelineBody({ data }: { data: Record<string, unknown> | null }): React.ReactElement {
  const tl = data as TimelineData | null;
  const events = Array.isArray(tl?.events) ? tl.events.slice(0, 10) : [];
  if (!events.length) return <div className="wg-empty">—</div>;
  return (
    <div className="wg-timeline">
      {events.map((e, i) => (
        <div key={i} className="wg-timeline-row">
          <span className="wg-timeline-time">{String(e.t).slice(11, 19) || String(e.t)}</span>
          <span>{String(e.label)}</span>
        </div>
      ))}
    </div>
  );
}
