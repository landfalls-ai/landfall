// The design's widget-card idiom: surface bg, hairline border, left accent
// rail (agent-built), uppercase title, status badge, body by type, and a
// provenance footer ("✦ executed · from: …").
//
// Feature 20260904-130050 (canvas widgets v3): the head carries the window the
// data was read for, the badge says exactly one of building / live / stale /
// snapshot / failed / no data (with "updated Ns ago"), a refresh action re-queries
// a query-backed card, and a card in flight dims instead of flashing empty.
import React from 'react';
import type { WidgetVM } from './types';
import { ChartBody, CodeFindingBody, GeoBody, LogViewBody, StatBody, TableBody, TimelineBody } from './bodies';
import { SourceBadge } from '../ds';
import { attributionLabel } from '../lib/attribution';

/** #1045: the data source this widget's content came from — the diagnosis
 * agent's real widget-build path (diagnosis.service.ts's buildAndRenderWidget)
 * stamps a flat `{source, operation, resource, moduleId, sha256}` provenance
 * onto agent.widget.executed, same source id agent.query already carries.
 * Absent/unrecognized shape (e.g. an older dashboard-stream widget) ⇒
 * undefined, and SourceBadge renders nothing rather than a placeholder. */
export function widgetSource(w: WidgetVM): string | undefined {
  const source = w.provenance?.source;
  return typeof source === 'string' && source ? source : undefined;
}

/** #1033: does this widget's content depend on a seq that's been flagged
 * wrong and quarantined? Pure + exported so it is unit-testable without
 * rendering anything. */
export function isQuarantinedWidget(w: WidgetVM, quarantinedSeqs: Set<number> | undefined): boolean {
  return Boolean(w.sourceSeqs?.some((seq) => quarantinedSeqs?.has(seq)));
}

/** "12s ago" / "3m ago" / "2h ago" for the badge; empty when unknown. */
export function agoLabel(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function clockOf(iso: string | undefined): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * The freshness a card may claim (FR-014): exactly one state, and `live` ONLY for
 * a widget that is in the batched refresh cycle (`refresh === 'live'`, which the
 * hook sets only for moduleId-backed widgets whose last fetch succeeded).
 * Incident #27's canvas once showed "live" on 28-minute-stale data because the
 * badge read the render status; it now reads the refresh state alone.
 */
export function statusBadge(w: WidgetVM, quarantined: boolean, now: number = Date.now()): React.ReactElement {
  // #1033: a widget whose content quotes a hypothesis/finding that has since
  // been flagged wrong and quarantined must stop claiming "live" — checked
  // first since "known wrong" is the stronger claim to make.
  if (quarantined && w.status === 'rendered') {
    return (
      <span className="wg-status wg-status--danger" title="Flagged wrong and quarantined — content may be out of date">
        ⚑ flagged wrong
      </span>
    );
  }
  if (w.status === 'pending' || w.refresh === 'building') return <span className="wg-status wg-status--muted">building…</span>;
  if (w.status === 'failed') return <span className="wg-status wg-status--danger">failed</span>;
  if (w.refresh === 'stale' || w.stale) {
    return (
      <span className="wg-status wg-status--warning" title={w.error ?? 'the last refresh failed'}>
        stale · last good{w.error ? ` · ${w.error}` : ''}
      </span>
    );
  }
  if (w.status === 'no-data') return <span className="wg-status wg-status--muted">no data in this window</span>;
  if (w.refresh === 'live') {
    const ago = agoLabel(w.fetchedAt, now);
    return <span className="wg-status wg-status--accent">live{ago ? ` · updated ${ago}` : ''}</span>;
  }
  // Anything else is a snapshot: data-only widgets (edge, status, remediation,
  // code finding) and query-backed widgets outside the refresh cycle.
  const at = clockOf(w.capturedAt ?? w.fetchedAt);
  return <span className="wg-status wg-status--muted">snapshot{at ? ` · ${at}` : ''}</span>;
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
  if (w.status === 'no-data' && !w.data) {
    return <div className="wg-empty">No data in this window{w.error ? ` (${w.error})` : ''}. Try the incident window.</div>;
  }
  switch (w.type) {
    case 'stat':
      return <StatBody data={w.data} />;
    case 'chart':
      return <ChartBody data={w.data} sliding={w.refresh === 'live'} />;
    case 'table':
      return <TableBody data={w.data} />;
    case 'logView':
      return <LogViewBody data={w.data} />;
    case 'timeline':
      return <TimelineBody data={w.data} />;
    case 'geo':
      return <GeoBody data={w.data} />;
    case 'codeFinding':
      return <CodeFindingBody data={w.data} />;
    default:
      return <div className="wg-failed">Unknown widget type: {w.type}</div>;
  }
}

/** Flex basis per type so the wall reflows like the design (chart and map wide). */
export function flexFor(type: string): string {
  switch (type) {
    case 'chart':
    case 'geo':
      return '2.4 1 460px';
    case 'stat':
      return '1 1 230px';
    default:
      return '1.5 1 340px';
  }
}

/**
 * Feature 20260817-095429: optional chrome injected by the sortable wall
 * (`CanvasWall`): a drag handle in the head, root style/attrs, a resize grip.
 * Absent when the card renders outside a wall (tests, expand overlay).
 */
export interface WidgetCardChrome {
  handle?: React.HTMLAttributes<HTMLElement> & { ref?: React.Ref<HTMLElement> };
  card?: { style?: React.CSSProperties; className?: string; ref?: (el: HTMLElement | null) => void; [k: `data-${string}`]: string | undefined };
  grip?: React.ReactNode;
}

interface WidgetCardProps {
  widget: WidgetVM;
  /** Re-triggers the wrGlow flash (chat "widget added" chips target cards). */
  flash?: boolean;
  /** #1033: seqs flagged wrong and quarantined (feature 029) — a widget whose
   * sourceSeqs intersects this stops claiming "live". */
  quarantinedSeqs?: Set<number>;
  /** Feature 20260817-095429: actions rendered in the head (expand, pin…). */
  actions?: React.ReactNode;
  /** 20260903-223324: rendered after the body — the Remediation widget's suggestion rows. */
  footer?: React.ReactNode;
  chrome?: WidgetCardChrome;
  /** 20260904-130050: a refresh is in flight for this card (dims, keeps the frame). */
  fetching?: boolean;
  /** 20260904-130050: re-query the canvas now (one batched call; shown on query-backed cards). */
  onRefresh?: () => void;
  /** Injected clock for deterministic tests. */
  now?: number;
}

/** The body plus (for edge widgets) the older versions, for the expand overlay. */
export function WidgetBody({ widget }: { widget: WidgetVM }): React.ReactElement {
  return <>{body(widget)}</>;
}

/** Feature 20260817-095429 (FR-001): edge widgets name their contributor via the
 * shared attribution helper; agent widgets keep the "executed · from" line. */
function provenanceLine(w: WidgetVM): React.ReactNode {
  if (w.attribution) return <>✦ shared by {attributionLabel(w.attribution)}</>;
  if (w.resource) return <>✦ executed · from: {w.resource}</>;
  return null;
}

export function WidgetCard({ widget, flash, quarantinedSeqs, actions, footer, chrome, fetching, onRefresh, now }: WidgetCardProps): React.ReactElement {
  const failed = widget.status === 'failed';
  const quarantined = isQuarantinedWidget(widget, quarantinedSeqs);
  const { style: chromeStyle, className: chromeClass, ref: chromeRef, ...chromeData } = chrome?.card ?? {};
  const HandleTag = 'button' as const;
  const versions = widget.versions ?? [];
  const refreshable = Boolean(widget.moduleId) && Boolean(onRefresh);
  return (
    <div
      className={`wg-card${failed ? ' wg-card--failed' : ''}${flash ? ' wg-card--flash' : ''}${fetching ? ' wg-card--fetching' : ''}${chromeClass ? ` ${chromeClass}` : ''}`}
      style={{ flex: flexFor(widget.type), ...chromeStyle }}
      data-widget-id={widget.id}
      data-widget-type={widget.type}
      ref={chromeRef}
      {...chromeData}
    >
      <div className="wg-head">
        {chrome?.handle && (
          <HandleTag type="button" {...(chrome.handle as React.ButtonHTMLAttributes<HTMLButtonElement>)}>
            ⠿
          </HandleTag>
        )}
        <span className="wg-title">{widget.title}</span>
        {widget.window?.label && (
          <span className="wg-window" title={`${widget.window.from} → ${widget.window.to}`}>
            {widget.window.label}
          </span>
        )}
        {widget.pinned && <span className="wg-pinned" title="Pinned to the shared canvas">pinned</span>}
        <SourceBadge sourceId={widgetSource(widget)} />
        {statusBadge(widget, quarantined, now)}
        {refreshable && (
          <button type="button" className="wg-action wg-refresh" title="Refresh the canvas now" aria-label="Refresh the canvas now" onClick={() => onRefresh?.()}>
            ↻
          </button>
        )}
        {actions}
      </div>
      <div className="wg-body">{body(widget)}</div>
      {footer}
      {versions.length > 0 && (
        <details className="wg-versions">
          <summary>
            {versions.length} previous version{versions.length === 1 ? '' : 's'}
          </summary>
          {versions.map((v) => (
            <div key={v.id} className="wg-version">
              <div className="wg-version-meta">
                #{v.sourceSeq}
                {v.attribution ? ` · ${attributionLabel(v.attribution)}` : ''}
              </div>
              {body(v)}
            </div>
          ))}
        </details>
      )}
      {provenanceLine(widget) && <div className="wg-provenance">{provenanceLine(widget)}</div>}
      {chrome?.grip}
    </div>
  );
}
