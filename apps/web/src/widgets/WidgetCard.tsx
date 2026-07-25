// The design's widget-card idiom: surface bg, hairline border, left accent
// rail (agent-built), uppercase title, status badge, body by type, and a
// provenance footer ("✦ executed · from: …").
import React from 'react';
import type { WidgetVM } from './types';
import { ChartBody, LogViewBody, StatBody, TableBody, TimelineBody } from './bodies';

function statusBadge(w: WidgetVM): React.ReactElement {
  const map: Record<string, { text: string; cls: string }> = {
    pending: { text: 'building…', cls: 'wg-status--muted' },
    rendered: { text: 'signed ✓ · live', cls: 'wg-status--accent' },
    'no-data': { text: 'no data', cls: 'wg-status--muted' },
    failed: { text: 'failed', cls: 'wg-status--danger' },
  };
  const s = map[w.status] ?? map.pending;
  if (w.stale) return <span className="wg-status wg-status--warning">stale · last good</span>;
  return <span className={`wg-status ${s.cls}`}>{s.text}</span>;
}

/** Chart/stat stroke color: error-ish resources plot red, the rest amber. */
function accentFor(w: WidgetVM): string {
  const hint = `${w.resource ?? ''} ${w.title}`.toLowerCase();
  return hint.includes('5xx') || hint.includes('error') ? 'var(--rd)' : 'var(--am)';
}

function body(w: WidgetVM): React.ReactElement | null {
  if (w.status === 'pending') {
    // feature 024 (US5): a live "building" skeleton while the agent drafts the
    // widget and runs its query — replaces data once agent.widget.executed lands.
    return (
      <div className="wg-skeleton" aria-label="building widget">
        <span className="wg-skel-bar wg-skel-bar--lg" />
        <span className="wg-skel-bar wg-skel-bar--md" />
        <span className="wg-skel-bar wg-skel-bar--sm" />
      </div>
    );
  }
  if (w.status === 'failed') {
    return <div className="wg-failed">⚠ {w.error}</div>;
  }
  if (w.status === 'no-data') {
    return <div className="wg-empty">No data for the incident window.</div>;
  }
  const color = accentFor(w);
  switch (w.type) {
    case 'stat':
      return <StatBody data={w.data} color={color} />;
    case 'chart':
      return <ChartBody data={w.data} color={color} />;
    case 'table':
      return <TableBody data={w.data} />;
    case 'logView':
      return <LogViewBody data={w.data} />;
    case 'timeline':
      return <TimelineBody data={w.data} />;
    default:
      return <div className="wg-failed">Unknown widget type: {w.type}</div>;
  }
}

/** Flex basis per type so the wall reflows like the mockup. */
function flexFor(type: string): string {
  switch (type) {
    case 'chart':
      return '2 1 440px';
    case 'stat':
      return '1 1 200px';
    default:
      return '1.5 1 340px';
  }
}

interface WidgetCardProps {
  widget: WidgetVM;
  /** Re-triggers the wrGlow flash (chat "widget added" chips target cards). */
  flash?: boolean;
}

export function WidgetCard({ widget, flash }: WidgetCardProps): React.ReactElement {
  const failed = widget.status === 'failed';
  return (
    <div
      className={`wg-card${failed ? ' wg-card--failed' : ''}${flash ? ' wg-card--flash' : ''}`}
      style={{ flex: flexFor(widget.type) }}
      data-widget-id={widget.id}
    >
      <div className="wg-head">
        <span className="wg-title">{widget.title}</span>
        {statusBadge(widget)}
      </div>
      <div className="wg-body">{body(widget)}</div>
      {widget.resource && <div className="wg-provenance">✦ executed · from: {widget.resource}</div>}
    </div>
  );
}
