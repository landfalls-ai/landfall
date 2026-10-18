// The design's widget-card idiom: surface bg, hairline border, left accent
// rail (agent-built), uppercase title, body by type.
//
// Feature 20260904-130050 (canvas widgets v3): the badge says exactly one of
// building / live / stale / snapshot / failed / no data (with "updated Ns ago"),
// and a card in flight dims instead of flashing empty.
//
// Feature 20260921-092354 (widget menu and info view): the RESTING FACE is the
// title, the body, ONE status dot and ONE ⋯ menu. The drag handle appears on
// hover or focus. The window chip, the source glyph, the pinned chip, the
// refresh button, the versions disclosure and the provenance line left the
// face; every one of them is in the menu or the info view instead. The
// `statusBadge` words survive as the dot's tooltip and accessible name
// (`widgets/status.ts`).
//
// specs/20261018-ui-overhaul (T040, FR-017): the card writes its flex basis as the CSS
// variable `--wg-flex` instead of an inline `flex`, so the wall's container queries
// (`widgets.css`) can size it by the wall's width; a flagged or stale card wears a visible
// tag, not only the dot's tooltip; an unreadable source reads "Source not read", the
// reason and one "Try again" (asking Beacon is in the card's ⋯ menu).
import React from 'react';
import type { WidgetVM } from './types';
import { DEFAULT_FLEX_BASIS, rendererFor } from './registry';
import { InfoTip, StatusDot, entityKeyOf } from '../ds';
import { agoLabel, isOutOfScopeReason, sourceUnavailable, statusOf, tagFor } from './status';
import { EMPTY_ACTION_LABEL, emptyStateActions, type EmptyAction } from './emptyState';
import { rangeChipLabel } from './viz/brush';

/** 20260921-102919: the interaction handlers a body may take (brush, hover). */
export interface WidgetInteractions {
  onBrush?: (range: { fromMs: number; toMs: number }) => void;
  onZoomOut?: () => void;
  sharedHoverMs?: number | null;
  onHoverChange?: (ms: number | null) => void;
  /** 20260921-140000: the slug a body needs to link an entity chip to its resource page. */
  slug?: string;
  /** 20260921-140000: a body's own ENTITY hover (distinct from the time hover above). */
  onEntityHover?: (key: string | null) => void;
  /**
   * 20260921-180000: what an empty card can offer to do next. Each is optional
   * because an offer that cannot fire is worse than no offer, and the rule in
   * `emptyState.ts` drops any the host did not wire.
   *
   * `onWidenToIncident` has to come from the page: the canvas window setter lives
   * there and the panel has never received it. The other two are already reachable.
   */
  onWidenToIncident?: () => void;
  onAskBeacon?: () => void;
  onRefreshWidget?: () => void;
  /** Whether the canvas is already on the incident window, so widening is not offered. */
  wideningWidens?: boolean;
  /** 20260921-180000: draw the bodies that bake an SVG height shorter. */
  compact?: boolean;
}

export { agoLabel };

/** #1045: the data source this widget's content came from — the diagnosis
 * agent's real widget-build path (diagnosis.service.ts's buildAndRenderWidget)
 * stamps a flat `{source, operation, resource, moduleId, sha256}` provenance
 * onto agent.widget.executed, same source id agent.query already carries.
 * Absent/unrecognized shape (e.g. an older dashboard-stream widget) ⇒
 * undefined. */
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

/**
 * The freshness a card may claim (FR-014): exactly one state, and `live` ONLY for
 * a widget that is in the batched refresh cycle. Kept as a function returning the
 * old badge element for callers that still want the text form (the info view);
 * the card face renders `statusDot` instead.
 */
export function statusBadge(w: WidgetVM, quarantined: boolean, now: number = Date.now()): React.ReactElement {
  const s = statusOf(w, quarantined, now);
  const cls = s.tone === 'danger' ? 'wg-status--danger' : s.tone === 'warning' ? 'wg-status--warning' : s.tone === 'success' ? 'wg-status--accent' : 'wg-status--muted';
  return (
    <span className={`wg-status ${cls}`} title={s.label}>
      {s.label}
    </span>
  );
}

/** Feature 20260921-092354 (FR-003): the one dot on the face; the words ride in the name. */
export function statusDot(w: WidgetVM, quarantined: boolean, now: number = Date.now()): React.ReactElement {
  const s = statusOf(w, quarantined, now);
  return (
    <button type="button" className="wg-dot" data-state={s.state} aria-label={s.label} title={s.label}>
      <StatusDot tone={s.tone} pulse={s.pulse} />
    </button>
  );
}

/**
 * The offers on a card that is showing nothing. The DECISION lives in
 * `emptyState.ts` as a pure function with its own test; this only draws it.
 */
function emptyActions(w: WidgetVM, ix: WidgetInteractions): React.ReactElement | null {
  const actions = emptyStateActions({
    status: w.status,
    wideningWidens: ix.wideningWidens === true,
    unavailable: sourceUnavailable(w),
    canWiden: Boolean(ix.onWidenToIncident),
    canAsk: Boolean(ix.onAskBeacon),
    canRefresh: Boolean(ix.onRefreshWidget),
  });
  if (!actions.length) return null;
  const run = (a: EmptyAction): void => {
    if (a === 'widen') ix.onWidenToIncident?.();
    else if (a === 'ask-beacon') ix.onAskBeacon?.();
    else ix.onRefreshWidget?.();
  };
  return (
    <span className="wg-empty-actions">
      {actions.map((a) => (
        <button key={a} type="button" className="wg-empty-action" onClick={() => run(a)}>
          {EMPTY_ACTION_LABEL[a]}
        </button>
      ))}
    </span>
  );
}

/**
 * What a card says when its source could not be read (T040). Three lines, in this order:
 * "Source not read", the reason, and ONE button (Try again). Asking Beacon why is in the
 * card's ⋯ menu, not a second button here. The difference between "could not read" and "no
 * activity" is an InfoTip, because it explains rather than gates. A source that is simply
 * outside the room's scope is the EXPECTED kind of unreadable: a quiet row, no retry.
 */
function unreadBody(w: WidgetVM, ix: WidgetInteractions): React.ReactElement {
  if (isOutOfScopeReason(w.error)) {
    return <div className="wg-quiet wg-empty--scope">Not in scope for this investigation. A person in the room can add it.</div>;
  }
  return (
    <div className="wg-unread wg-empty--unavailable">
      <div className="wg-unread-head">
        <b>Source not read</b>
        <InfoTip label="About an unread source" side="bottom">
          A source that could not be read is not the same as no activity. Try again, or ask Beacon why from this card&apos;s menu.
        </InfoTip>
      </div>
      {w.error && <div className="wg-unread-reason">{w.error}</div>}
      {emptyActions(w, ix)}
    </div>
  );
}

function body(w: WidgetVM, ix: WidgetInteractions = {}): React.ReactElement | null {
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
    return <div className="wg-failed">{unreadBody(w, ix)}</div>;
  }
  if (w.status === 'no-data' && !w.data) {
    // 20260921-180000: the card's words and the dot's words come from the SAME
    // decision, so the two can never disagree about whether a source was unreachable
    // or a window was simply empty.
    if (sourceUnavailable(w)) {
      return <div className="wg-empty">{unreadBody(w, ix)}</div>;
    }
    return (
      <div className="wg-empty">
        No data in this window{w.error ? ` (${w.error})` : ''}.{emptyActions(w, ix)}
      </div>
    );
  }
  // pluggable-core US5 (T106): the body per type is a registry lookup (registry.ts),
  // no longer a switch here; an unknown type keeps its visible failure line.
  const renderer = rendererFor(w.type);
  if (!renderer) return <div className="wg-failed">Unknown widget type: {w.type}</div>;
  const Body = renderer.Body;
  // 20260921-102919: a zoomed widget's range is fixed, so it never "slides".
  return (
    <Body
      data={w.data}
      sliding={w.refresh === 'live' && !w.override}
      onBrush={ix.onBrush}
      onZoomOut={ix.onZoomOut}
      sharedHoverMs={ix.sharedHoverMs}
      onHoverChange={ix.onHoverChange}
      slug={ix.slug}
      onEntityHover={ix.onEntityHover}
      compact={ix.compact}
    />
  );
}

/**
 * Every entity key this card holds: the widget's own (phase 3) plus any its DATA names
 * (feature 20260921-140000 — a topology card names a node per resource, an audit card a
 * target per event). The canvas cross-highlight asks whether a card CONTAINS the hovered
 * entity; keying on the single card-level entity, as phase 3 did, dimmed a whole topology
 * card whenever another card's chip was hovered, which is the opposite of useful.
 */
export function widgetEntityKeys(widget: WidgetVM): string[] {
  const keys = new Set<string>();
  if (widget.entity) keys.add(entityKeyOf(widget.entity));
  const d = widget.data as Record<string, unknown> | null;
  if (d) {
    if (widget.type === 'graph' && Array.isArray(d.nodes)) {
      for (const n of d.nodes as Array<{ entity?: { kind: string; id: string } }>) if (n?.entity) keys.add(entityKeyOf(n.entity));
    }
    if (widget.type === 'events' && Array.isArray(d.events)) {
      for (const e of d.events as Array<{ target?: { kind: string; id: string } }>) if (e?.target) keys.add(entityKeyOf(e.target));
    }
  }
  return [...keys].sort();
}

/** Flex basis per type so the wall reflows like the design (chart and map wide); the registry's value. */
export function flexFor(type: string): string {
  return rendererFor(type)?.flexBasis ?? DEFAULT_FLEX_BASIS;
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
  /** 20260921-092354: the ⋯ menu (a `WidgetMenu`), rendered last in the head. */
  menu?: React.ReactNode;
  /** 20260921-092354: the card with an open menu is raised above its siblings. */
  menuOpen?: boolean;
  /** Rendered after the body. (Until 2026-09-28 this carried the Remediation
   * widget's suggestion rows; those are the canvas Suggestions section now.) */
  footer?: React.ReactNode;
  chrome?: WidgetCardChrome;
  /** 20260904-130050: a refresh is in flight for this card (dims, keeps the frame). */
  fetching?: boolean;
  /** Injected clock for deterministic tests. */
  now?: number;
  /** 20260921-102919 (brush to zoom): a span selected on the body; only passed for query-backed widgets. */
  onBrush?: WidgetInteractions['onBrush'];
  /** 20260921-102919: clear this widget's own window (back control, Escape, menu). */
  onZoomOut?: () => void;
  /** 20260921-102919: the canvas-wide hover to mirror, and this card's own hover. */
  sharedHoverMs?: number | null;
  onHoverChange?: (ms: number | null) => void;
  /** 20260921-140000: the slug a body needs to link an entity chip to its resource page. */
  slug?: string;
  /** 20260921-140000: an entity hover raised from inside the BODY (a graph node, an
   *  audit target), distinct from the time hover above. */
  onEntityHover?: (key: string | null) => void;
  /** 20260921-112107 (FR-009): another entity is being highlighted and this card does
   *  not hold it. 20260921-140000 changed the caller's rule from equals to CONTAINS. */
  dimmed?: boolean;
  /** 20260921-180000: draw the bodies that bake an SVG height shorter. */
  compact?: boolean;
  /** 20260921-180000: what an empty or failed card offers to do next. */
  onWidenToIncident?: () => void;
  onAskBeacon?: () => void;
  onRefreshWidget?: () => void;
  wideningWidens?: boolean;
}

/** The body alone (the expand overlay and the info view's versions list). */
export function WidgetBody({ widget }: { widget: WidgetVM }): React.ReactElement {
  return <>{body(widget)}</>;
}

export function WidgetCard({ widget, flash, quarantinedSeqs, menu, menuOpen, footer, chrome, fetching, now, onBrush, onZoomOut, sharedHoverMs, onHoverChange, slug, onEntityHover, dimmed, compact, onWidenToIncident, onAskBeacon, onRefreshWidget, wideningWidens }: WidgetCardProps): React.ReactElement {
  const failed = widget.status === 'failed';
  const quarantined = isQuarantinedWidget(widget, quarantinedSeqs);
  const { style: chromeStyle, className: chromeClass, ref: chromeRef, ...chromeData } = chrome?.card ?? {};
  const HandleTag = 'button' as const;
  const zoomed = Boolean(widget.override);
  const status = statusOf(widget, quarantined, now);
  const tag = tagFor(status);
  return (
    <div
      className={`wg-card${failed ? ' wg-card--failed' : ''}${tag ? ` wg-card--${status.state}` : ''}${flash ? ' wg-card--flash' : ''}${fetching ? ' wg-card--fetching' : ''}${menuOpen ? ' wg-card--menu-open' : ''}${zoomed ? ' wg-card--zoomed' : ''}${dimmed ? ' wg-card--dimmed' : ''}${chromeClass ? ` ${chromeClass}` : ''}`}
      style={{ '--wg-flex': flexFor(widget.type), ...chromeStyle } as React.CSSProperties}
      data-widget-id={widget.id}
      data-widget-type={widget.type}
      data-entity={widget.entity ? entityKeyOf(widget.entity) : undefined}
      // 20260921-140000: every entity this card HOLDS, not just the one the widget is
      // "about". A topology or audit card names many, and the canvas dim rule asks
      // whether a card CONTAINS the hovered entity rather than whether its single
      // entity equals it (phase 3 only ever had single-entity cards).
      data-entities={widgetEntityKeys(widget).join(' ') || undefined}
      ref={chromeRef}
      {...chromeData}
      onKeyDown={(e) => {
        // 20260921-102919 (FR-006): Escape anywhere inside a zoomed card zooms out
        // (an open menu consumes Escape first to close itself).
        if (e.key === 'Escape' && zoomed && onZoomOut && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation(); // the zoom-out IS the Escape; no ancestor gets a second one
          onZoomOut();
        }
      }}
    >
      <div className="wg-head">
        {chrome?.handle && (
          <HandleTag type="button" {...(chrome.handle as React.ButtonHTMLAttributes<HTMLButtonElement>)} className={`wg-handle${chrome.handle.className ? ` ${chrome.handle.className}` : ''}`}>
            ⠿
          </HandleTag>
        )}
        <span className="wg-title">{widget.title}</span>
        {tag && (
          <span className={`wg-tag wg-tag--${tag.tone}`} data-testid="widget-tag" title={tag.title}>
            {tag.label}
          </span>
        )}
        {widget.override && (
          <>
            <span className="wg-range" title={`${widget.override.from} → ${widget.override.to}`}>
              {rangeChipLabel(widget.override.from, widget.override.to, now)}
            </span>
            {onZoomOut && (
              <button type="button" className="wg-range-back" aria-label="Zoom out" title="Zoom out (Escape)" onClick={onZoomOut}>
                ⟲
              </button>
            )}
          </>
        )}
        {statusDot(widget, quarantined, now)}
        {menu}
      </div>
      <div className="wg-body">{body(widget, { onBrush, onZoomOut, sharedHoverMs, onHoverChange, slug, onEntityHover, compact, onWidenToIncident, onAskBeacon, onRefreshWidget, wideningWidens })}</div>
      {footer}
      {chrome?.grip}
    </div>
  );
}
