// The design's widget-card idiom: surface bg, hairline border, left accent
// rail (agent-built), uppercase title, status badge, body by type, and a
// provenance footer ("✦ executed · from: …").
import React from 'react';
import type { WidgetVM } from './types';
import { ChartBody, CodeFindingBody, LogViewBody, StatBody, TableBody, TimelineBody } from './bodies';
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

function statusBadge(w: WidgetVM, quarantined: boolean): React.ReactElement {
  const map: Record<string, { text: string; cls: string }> = {
    pending: { text: 'building…', cls: 'wg-status--muted' },
    rendered: { text: 'signed ✓ · live', cls: 'wg-status--accent' },
    'no-data': { text: 'no data', cls: 'wg-status--muted' },
    failed: { text: 'failed', cls: 'wg-status--danger' },
  };
  const s = map[w.status] ?? map.pending;
  // #1033: a widget whose content quotes a hypothesis/finding that has since
  // been flagged wrong and quarantined must stop claiming "signed ✓ · live" —
  // checked before `stale` (feature 032's SLO staleness is a different,
  // unrelated concept) since "known wrong" is the stronger claim to make.
  if (quarantined && w.status === 'rendered') {
    return (
      <span className="wg-status wg-status--danger" title="Flagged wrong and quarantined — content may be out of date">
        ⚑ flagged wrong
      </span>
    );
  }
  if (w.stale) return <span className="wg-status wg-status--warning">stale · last good</span>;
  // Feature 20260812-010632 (US3, T032/FR-011): "live" is a claim about an
  // ACTIVE refresh subscription (useLiveWidgets.ts's moduleId-gated 15s
  // poll) — not about whether the widget rendered successfully. A widget
  // with no moduleId (every hand-built diagnosis-agent status/remediation
  // widget, structurally, per apps/web/src/widgets/projectWidgets.ts) is
  // NOT wired into that poll and must not say "live", which is definitionally
  // false the moment its underlying data changes and nothing re-renders it.
  // Live-verified: incident #27's canvas showed this exact badge on data
  // frozen 28+ minutes stale.
  if (w.status === 'rendered' && !w.moduleId) {
    return <span className="wg-status wg-status--muted">rendered · not live</span>;
  }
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
    case 'codeFinding':
      return <CodeFindingBody data={w.data} />;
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
   * sourceSeqs intersects this stops claiming "signed ✓ · live". */
  quarantinedSeqs?: Set<number>;
  /** Feature 20260817-095429: actions rendered in the head (expand, pin…). */
  actions?: React.ReactNode;
  /** 20260903-223324: rendered after the body — the Remediation widget's suggestion rows. */
  footer?: React.ReactNode;
  chrome?: WidgetCardChrome;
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

export function WidgetCard({ widget, flash, quarantinedSeqs, actions, footer, chrome }: WidgetCardProps): React.ReactElement {
  const failed = widget.status === 'failed';
  const quarantined = isQuarantinedWidget(widget, quarantinedSeqs);
  const { style: chromeStyle, className: chromeClass, ref: chromeRef, ...chromeData } = chrome?.card ?? {};
  const HandleTag = 'button' as const;
  const versions = widget.versions ?? [];
  return (
    <div
      className={`wg-card${failed ? ' wg-card--failed' : ''}${flash ? ' wg-card--flash' : ''}${chromeClass ? ` ${chromeClass}` : ''}`}
      style={{ flex: flexFor(widget.type), ...chromeStyle }}
      data-widget-id={widget.id}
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
        {widget.pinned && <span className="wg-pinned" title="Pinned to the shared canvas">pinned</span>}
        <SourceBadge sourceId={widgetSource(widget)} />
        {statusBadge(widget, quarantined)}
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
