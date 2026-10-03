// The right canvas column: the agent-built widget wall plus the hypothesis
// card and the live agent-activity lane, all folded from real timeline events.
import React, { useEffect } from 'react';
import { AgentMark, Card, Chip, SectionLabel, BackButton, Menu, Modal, SidePanel, useElementWidth } from '../ds';
import { WidgetCard, WidgetBody, ArtifactCard, widgetEntityKeys, type WidgetVM, type ArtifactVM } from '../widgets';
import { WidgetMenu } from '../widgets/WidgetMenu';
import { WidgetInfoBody } from '../widgets/WidgetInfoPanel';
import type { IncidentEvent } from '../api/incidents';
import { AGENT_NAME, fmtTime } from '../lib/format';
import { attributionLabel } from '../lib/attribution';
import { isNote } from '../lib/findings';
import { IncidentSubTabs } from '../shared/IncidentSubTabs';
import { useWarroomStore } from './state/warroomStore';
import { keepsOwnSize, loadDensity, saveDensity, type CanvasDensity } from './state/canvasDensity';
import { useSharedLayout } from './hooks/useSharedLayout';
import { warRoomHost } from '../host';
import { askBeaconAbout } from '../widgets/WidgetMenu';
import { otherInvestigators, type OtherInvestigatorGroup } from './otherInvestigators';
import { CanvasWall, type WallItem } from './CanvasWall';
import { SuggestionsCard } from './SuggestionsCard';
import { SUGGESTIONS_SECTION_ID } from './suggestions';
import type { MarkAppliedHandler } from './hooks/useMarkApplied';
import { StartInvestigation, type StartInput } from './WarRoomHeader';
import { useHiddenWidgets } from './hooks/useHiddenWidgets';
import { useWidgetDetail } from './hooks/useWidgetDetail';

/**
 * A Demo sandbox room marks itself with the same `demo.marked` event as the older
 * guided demo, plus a `practice` object (specs/20261002-124029-practice-rooms).
 */
function isPracticeMarkerPayload(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null) return false;
  const practice = (payload as Record<string, unknown>)['practice'];
  return typeof practice === 'object' && practice !== null;
}

/**
 * Feature 20260921-092354 (FR-008, research R2): the info panel docks beside
 * the wall only when the CANVAS is at least this wide; narrower, it is an
 * overlay. Measured on `.wr-canvas` itself, never the viewport — the chat
 * panel shares the row and its width is the viewer's.
 */
export const INFO_DOCK_MIN_WIDTH = 960;

/**
 * 2026-09-28 (room copy and declare): the shared canvas's one-line byline
 * says WHO built what is on it. It used to read "✦ built by the agent" on
 * every canvas, which hid that Beacon builds some cards and people pin others
 * from their own agents' sub-investigations. `beacon` counts Beacon's own
 * widgets, `pinned` the ones a person pinned from a teammate's agent.
 */
export function canvasByline(beacon: number, pinned: number): string {
  if (beacon > 0 && pinned > 0) return `✦ Built by ${AGENT_NAME}, plus widgets people pinned from their agents`;
  if (beacon > 0) return `✦ Built by ${AGENT_NAME} · ask in chat to reshape it`;
  if (pinned > 0) return 'Widgets people pinned from their agents';
  return `${AGENT_NAME}'s widgets and the ones people pin from their agents show up here`;
}

// Feature 048 framed `Status page` / `Postmortem` / `Comms` as views OF this
// incident (sub-tabs beside the canvas), not places you leave it to reach.
// The strip itself now lives in `features/shared/IncidentSubTabs` so the doc
// pages carry the same tabs and every switch is a client-side navigation.

function HypothesisCard({ events }: { events: IncidentEvent[] }): React.ReactElement | null {
  const latest = [...events].reverse().find((e) => e.type === 'agent.hypothesis.raised');
  if (!latest) return null;
  const p = latest.payload as {
    statement?: string;
    confidence?: number;
    evidence?: string[];
    unsupported?: boolean;
    evidenceDenied?: string[];
  };
  const confidence = typeof p.confidence === 'number' ? Math.round(p.confidence * 100) : null;
  // #1155: sanitizeHypothesisEvidence (#1032) self-flags a hypothesis whose
  // cited evidence was all denied — a bare confidence % here would present it
  // identically to an evidence-backed claim, exactly what that fix exists to
  // prevent. Suppress the confidence meter and say what was denied instead.
  const unsupported = p.unsupported === true;
  const denied = Array.isArray(p.evidenceDenied)
    ? p.evidenceDenied.filter((d): d is string => typeof d === 'string')
    : [];
  return (
    <Card rail={unsupported ? 'danger' : 'strong'} style={{ flex: '1 1 300px' }}>
      <SectionLabel>
        Root-cause hypothesis
        {unsupported && (
          <>
            {' '}
            <span
              className="wg-status wg-status--danger"
              title="Every resource this hypothesis cited was denied — it is a guess, not an evidence-backed claim"
            >
              ⚠ unsupported
            </span>
          </>
        )}
      </SectionLabel>
      <div className="wr-hypothesis-claim">{String(p.statement ?? '')}</div>
      {unsupported ? (
        <div className="wr-confidence">
          No admitted evidence backs this hypothesis
          {confidence !== null && (
            <span className="wr-confidence-value" style={{ color: 'var(--t3)', textDecoration: 'line-through' }}>
              {confidence}%
            </span>
          )}
        </div>
      ) : (
        confidence !== null && (
          <>
            <div className="wr-confidence">
              Confidence <span className="wr-confidence-value">{confidence}%</span>
            </div>
            <div className="wr-confidence-track">
              <div className="wr-confidence-fill" style={{ width: `${confidence}%` }} />
            </div>
          </>
        )
      )}
      {denied.length > 0 && (
        <div className="wr-evidence">
          {denied.map((d, i) => (
            <Chip key={i}>⛔ denied · {d}</Chip>
          ))}
        </div>
      )}
      {Array.isArray(p.evidence) && p.evidence.length > 0 && (
        <div className="wr-evidence">
          {p.evidence.map((ev, i) => (
            <Chip key={i}>{String(ev)}</Chip>
          ))}
        </div>
      )}
      <div className="wg-provenance" style={{ marginTop: 10 }}>
        ✦ raised by {AGENT_NAME}{latest.occurredAt ? ` · ${fmtTime(latest.occurredAt)}` : ''}
      </div>
    </Card>
  );
}

function AgentActivityCard({
  events,
  investigation,
}: {
  events: IncidentEvent[];
  investigation: 'idle' | 'running' | 'concluded' | 'gaveup';
}): React.ReactElement | null {
  const queries = events.filter((e) => e.type === 'agent.query').slice(-14);
  if (!queries.length) return null;
  // Feature 20260817-095429 (FR-003): "live" is a claim about a run in
  // progress — the label used to be hardcoded, and Landfall 51's canvas said
  // "live" eight hours after the run gave up.
  const live = investigation === 'running';
  return (
    <Card rail={live ? 'success' : undefined} style={{ flex: '1.5 1 360px' }}>
      <SectionLabel>
        Agent activity ·{' '}
        <span style={{ color: live ? 'var(--gn)' : 'var(--t3)' }}>{live ? 'live' : 'ended'}</span>
      </SectionLabel>
      <div className="wr-lane">
        {queries.map((e, i) => {
          const p = e.payload as { denied?: boolean; source?: string; operation?: string; resource?: string };
          return (
            <div
              key={e.seq ?? i}
              className={`wr-lane-line ${p.denied ? 'wr-lane-line--denied' : 'wr-lane-line--ok'}`}
            >
              {p.denied
                ? `⛔ denied ${p.source || p.operation ? `${String(p.source ?? '')}/${String(p.operation ?? '')} · ` : ''}${String(p.resource ?? '')}`
                : `✓ ${String(p.source ?? '')}/${String(p.operation ?? '')} · ${String(p.resource ?? '')}`}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** One member's sub-investigation (feature 022): their dashboard + trail. */
export interface SubInvestigation {
  humanActorId: string;
  edgeAgentLabel?: string;
  displayName?: string;
  kind?: 'member' | 'guest' | 'agent';
  /** Widgets THIS member's edge agent contributed (their dashboard). */
  widgets: WidgetVM[];
  /** Their findings/hypotheses/queries, oldest first. */
  trail: IncidentEvent[];
  /** Artifacts THIS member/agent shared into the room (feature 025). */
  artifacts: ArtifactVM[];
}

function trailLine(e: IncidentEvent): string {
  const p = e.payload as Record<string, unknown>;
  switch (e.type) {
    case 'edge.finding': return `${isNote(p) ? '◇ note' : '◆ finding'} — ${String(p.text ?? '')}`;
    case 'edge.hypothesis': return `? hypothesis — ${String(p.statement ?? '')}`;
    case 'edge.query': return `✓ queried ${String(p.source ?? '')}/${String(p.operation ?? '')} · ${String(p.resource ?? '')}`;
    case 'edge.action.proposed': return `◇ suggested — ${String(p.description ?? '')}`;
    case 'edge.widget': return `▦ widget — ${String(p.title ?? '')}`;
    default: return e.type;
  }
}

function SubInvestigationTrail({ sub }: { sub: SubInvestigation }): React.ReactElement {
  return (
    <Card rail="strong" style={{ flex: '1.5 1 360px' }}>
      <SectionLabel>Investigation trail</SectionLabel>
      {sub.trail.length === 0 && <div className="wg-empty">Nothing published yet.</div>}
      <div className="wr-lane">
        {sub.trail.map((e, i) => (
          <div key={e.seq ?? i} className="wr-lane-line wr-lane-line--ok">
            {trailLine(e)}
            {e.occurredAt ? <span style={{ color: 'var(--t3)' }}> · {fmtTime(e.occurredAt)}</span> : null}
          </div>
        ))}
      </div>
    </Card>
  );
}

// feature 115 (US3): OtherInvestigatorGroup + otherInvestigators() now live
// in `./otherInvestigators.ts` — a standalone module with no api-barrel
// dependency, so the decision stays unit-testable without dragging in the
// Vite-only api client (this file itself pulls it in via ArtifactList →
// ArtifactCard → fetchArtifactBlob, matching `shadowBadge.ts`'s own
// established reason for existing separately from `useAdmission`).

/** feature 115 (US3): the "Other investigators found" section — a
 * SEPARATE list from the focused investigator's own trail, never merged
 * into it, so FR-007's "distinguishable from the focused investigator's
 * own contributions" holds by construction. Silent (renders nothing) when
 * there is nothing to cross-reference — Edge Case 3. */
function OtherInvestigatorsSection({ groups }: { groups: OtherInvestigatorGroup[] }): React.ReactElement | null {
  if (groups.length === 0) return null;
  return (
    <Card style={{ flex: '1.5 1 360px' }}>
      <SectionLabel>Other investigators found</SectionLabel>
      {groups.map((g) => {
        const who = attributionLabel(g);
        return (
          <div key={g.humanActorId} className="wr-other-investigator">
            <div className="wr-other-investigator-name">{who}</div>
            <div className="wr-lane">
              {g.trail.map((e, i) => (
                <div key={e.seq ?? i} className="wr-lane-line wr-lane-line--muted">
                  {trailLine(e)}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </Card>
  );
}

interface CanvasPanelProps {
  /** For the sub-tab strip's links + the empty-state CTA's org context. */
  slug: string;
  incident: string;
  widgets: WidgetVM[];
  events: IncidentEvent[];
  /** Artifacts shared into the room (feature 025), shown on the shared canvas. */
  artifacts?: ArtifactVM[];
  /** When set, the canvas shows this member's sub-investigation instead. */
  sub?: SubInvestigation | null;
  onExitSub?: () => void;
  /** Feature 029: an extra panel (context vetting) shown atop the shared canvas. */
  extra?: React.ReactNode;
  /** Feature 048 — the empty canvas becomes the primary "Start investigation"
   * call to action, wired to the SAME handler/state as the header's button. */
  investigation: 'idle' | 'running' | 'concluded' | 'gaveup';
  /** Feature 20260921-101054 (FR-027): `{ focus }` when a suspicion was
   * typed; a method signature so a `() => void` page handler still fits. */
  onStart(input?: StartInput): void;
  /** #1132: the incident is archived — the empty state must explain that
   * instead of offering "Start investigation" as the next step. */
  archived?: boolean;
  /** #1031: mirrors WarRoomHeader's startError — same handler, same refusal. */
  startError?: string | null;
  /** #1033: seqs flagged wrong and quarantined (feature 029) — passed straight
   * through to WidgetCard so a widget echoing a debunked hypothesis/finding
   * stops claiming "signed ✓ · live". */
  quarantinedSeqs?: Set<number>;
  /** Feature 20260817-095429 (FR-014): edge widgets pinned to the shared
   * canvas (already folded + supersession-resolved by the page). */
  pinnedWidgets?: WidgetVM[];
  onPin?: (sourceSeq: number) => void;
  onUnpin?: (sourceSeq: number) => void;
  /** 2026-09-28: the canvas Suggestions section (every suggestion, Beacon's
   * and any agent's): whether the incident is open, and how to record a
   * suggestion as applied outside Landfall (`useMarkApplied().record`). */
  incidentOpen?: boolean;
  onMarkApplied?: MarkAppliedHandler;
  /** An unknown `?sub=` landed here: say so once (FR-013 edge case). */
  subNotice?: string | null;
  /** 20260904-130050: the window + live control row, rendered first in the wall. */
  toolbar?: React.ReactNode;
  /** 20260904-130050: a refresh cycle is in flight (query-backed cards dim). */
  fetching?: boolean;
  /** 20260904-130050: re-query the canvas now (one batched call). */
  onRefresh?: () => void;
  /** 20260921-092354 (US3): re-query ONE widget from its menu. */
  onRefreshOne?: (widgetId: string) => void;
  /** 20260921-092354 (US3): widgets with a single-widget refresh in flight. */
  fetchingIds?: Set<string>;
  /** 20260921-102919 (brush to zoom): a span was selected on a query-backed widget. */
  onBrush?: (widgetId: string, range: { from: string; to: string }) => void;
  /** 20260921-102919: clear the widget's own window. */
  onZoomOut?: (widgetId: string) => void;
  /** 20260921-102919: promote the widget's window to the canvas window. */
  onApplyRange?: (widgetId: string) => void;
  /**
   * 20260921-180000: widen the canvas to the incident window, offered from an empty
   * card. It has to come from the page because the window setter lives there; the
   * panel has never received it. `onApplyRange` is the opposite direction — it
   * promotes one widget's range to the canvas.
   */
  onWidenToIncident?: () => void;
  /** Whether the canvas is already on the incident window, so widening is not offered. */
  wideningWidens?: boolean;
  /**
   * 20260921-190000: force the read-only branch (a test seam, the exact shape
   * `RoomBar`/`RoomPanel` already use) — omitted, this falls back to
   * `warRoomHost().canWrite === false`. Gates the new Share control, the
   * panel's first write affordance to consult `canWrite` at all.
   */
  readOnly?: boolean;
}

/** Feature 20260921-092354: the `hidden (n)` control beside the toolbar. */
function HiddenControl({ hidden, titles, onShow, onShowAll }: { hidden: Set<string>; titles: Map<string, string>; onShow: (id: string) => void; onShowAll: () => void }): React.ReactElement | null {
  const ids = [...hidden].filter((id) => titles.has(id));
  if (ids.length === 0) return null;
  return (
    <div className="wr-hidden-control" data-testid="hidden-control">
      <Menu
        label="Hidden widgets"
        triggerLabel={`${ids.length} hidden widget${ids.length === 1 ? '' : 's'}`}
        triggerClassName="wr-toolbar-btn wr-hidden-trigger"
        triggerAttrs={{ 'data-hidden-count': String(ids.length) }}
        items={[
          ...ids.map((id) => ({ id: `show-${id}`, label: `Show · ${titles.get(id) ?? id}`, onSelect: () => onShow(id) })),
          { id: 'show-all', label: 'Show all', separatorBefore: true, onSelect: onShowAll },
        ]}
      >
        hidden ({ids.length})
      </Menu>
    </div>
  );
}

export function CanvasPanel({
  slug,
  incident,
  widgets,
  events,
  artifacts = [],
  sub,
  onExitSub,
  extra,
  investigation,
  onStart,
  archived = false,
  startError = null,
  quarantinedSeqs,
  pinnedWidgets = [],
  onPin,
  onUnpin,
  incidentOpen,
  onMarkApplied,
  subNotice = null,
  toolbar = null,
  fetching = false,
  onRefresh,
  onRefreshOne,
  fetchingIds,
  onBrush,
  onZoomOut,
  onApplyRange,
  onWidenToIncident,
  wideningWidens,
  readOnly,
}: CanvasPanelProps): React.ReactElement {
  const flashWidgetId = useWarroomStore((s) => s.flashWidgetId);
  const clearFlash = useWarroomStore((s) => s.clearFlash);
  const jumpTo = useWarroomStore((s) => s.jumpTo);
  // 20260921-102919 (FR-012): one hovered time for every time-axis chart on the canvas.
  const hoverMs = useWarroomStore((s) => s.hoverMs);
  const setHoverMs = useWarroomStore((s) => s.setHoverMs);

  useEffect(() => {
    if (!flashWidgetId) return;
    document
      .querySelector(`[data-widget-id="${CSS.escape(flashWidgetId)}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const h = setTimeout(clearFlash, 950);
    return () => clearTimeout(h);
  }, [flashWidgetId, clearFlash]);

  // ---- Feature 20260921-092354: menu, info view, hidden set -----------------
  const scope = sub ? `sub:${sub.humanActorId}` : 'shared';
  const allWidgets: WidgetVM[] = sub ? sub.widgets : [...widgets, ...pinnedWidgets];
  const presentIds = allWidgets.map((w) => w.id);
  const hiddenApi = useHiddenWidgets(slug, incident, scope, presentIds);
  // 20260921-180000: the ONE per-viewer layout instance. It lives here and is passed
  // down to `CanvasWall`, which used to create its own; a second instance here would
  // read a frozen copy (the hook seeds from localStorage at mount and reloads only on
  // a key change), so a card dragged taller in the wall would still be shrunk by
  // compact mode. Compact must see the size the grip just wrote.
  // 20260921-190000: `useSharedLayout` wraps that same instance with the fold + the
  // adoption state machine, exposing the identical `CanvasLayoutApi` shape (so
  // `<CanvasWall layout={...}>` needs no change) plus the Share action and the offer.
  const cardLayout = useSharedLayout(slug, incident, scope, events);
  // FR-034's own pattern (`RoomBar.tsx`/`RoomPanel.tsx`): the Share control is the
  // first write affordance CanvasPanel owns, and the first to consult this.
  const isReadOnly = readOnly ?? warRoomHost().canWrite === false;
  const titles = new Map(allWidgets.map((w) => [w.id, w.title]));

  const [menuOpenId, setMenuOpenId] = React.useState<string | null>(null);
  const [expanded, setExpanded] = React.useState<WidgetVM | null>(null);
  const [info, setInfo] = React.useState<{ widgetId: string; returnFocus: HTMLElement | null } | null>(null);
  const infoWidget = info ? allWidgets.find((w) => w.id === info.widgetId) ?? null : null;
  const detail = useWidgetDetail(slug, incident, infoWidget?.id ?? null, infoWidget?.moduleId);
  const [canvasRef, canvasWidth] = useElementWidth<HTMLElement>(0);
  const docked = canvasWidth >= INFO_DOCK_MIN_WIDTH;
  const infoTitleRef = React.useRef<HTMLHeadingElement>(null);
  // Focus restore happens OUTSIDE the state updater (updaters must stay pure;
  // Strict Mode double-invokes them).
  const infoRef = React.useRef(info);
  infoRef.current = info;
  const closeInfo = React.useCallback(() => {
    const returnFocus = infoRef.current?.returnFocus ?? null;
    setInfo(null);
    returnFocus?.focus();
  }, []);
  // A widget that left the canvas (superseded, hidden) closes its panel.
  useEffect(() => {
    if (info && !infoWidget) setInfo(null);
  }, [info, infoWidget]);
  // Focus moves to the panel title on open / switch (the caller's job, R2).
  useEffect(() => {
    if (info) infoTitleRef.current?.focus();
  }, [info?.widgetId]);

  // 20260921-112107 (FR-009): while an entity chip is hovered, cards on other entities dim.
  const [highlightEntity, setHighlightEntity] = React.useState<string | null>(null);
  // 20260921-180000: how tightly this viewer likes the wall. Read once on mount,
  // because it is a preference rather than incident state and nothing else writes it.
  const [density, setDensity] = React.useState<CanvasDensity>(() => loadDensity());
  const toggleDensity = React.useCallback(() => {
    setDensity((cur) => {
      const next: CanvasDensity = cur === 'compact' ? 'comfortable' : 'compact';
      saveDensity(next);
      return next;
    });
  }, []);
  const infoBody = infoWidget ? (
    <WidgetInfoBody
      widget={infoWidget}
      detail={detail.detail}
      detailState={detail.state}
      quarantinedSeqs={quarantinedSeqs}
      onJumpToSeq={jumpTo}
      slug={slug}
      onEntityHover={setHighlightEntity}
    />
  ) : null;
  const infoLabel = infoWidget ? `Widget info: ${infoWidget.title}` : 'Widget info';
  const infoOverlay =
    infoWidget && !docked ? (
      <div className="wr-info-overlay">
        <Modal title={infoWidget.title} onClose={closeInfo} width={720}>
          <h2 className="wr-info-overlay-title" tabIndex={-1} ref={infoTitleRef}>
            {infoLabel}
          </h2>
          {infoBody}
        </Modal>
      </div>
    ) : null;
  const infoDocked =
    infoWidget && docked ? (
      <SidePanel title={infoWidget.title} label={infoLabel} onClose={closeInfo} titleRef={infoTitleRef} className="wr-info">
        {infoBody}
      </SidePanel>
    ) : null;
  const expandOverlay = expanded ? (
    <div className="wr-expand">
      <Modal title={expanded.title} onClose={() => setExpanded(null)}>
        <div className="wr-expand-body">
          <div className="wg-body">
            <WidgetBody widget={expanded} />
          </div>
        </div>
      </Modal>
    </div>
  ) : null;

  // Feature 20260817-095429 (FR-015/FR-016): every card in the wall is a
  // sortable item. Feature 20260921-092354: its actions live in ONE ⋯ menu.
  const widgetItem = (w: WidgetVM, pin?: { pinned: boolean; onPin?: () => void; onUnpin?: () => void }): WallItem => ({
    id: w.id,
    render: (chrome) => (
      <WidgetCard
        key={w.id}
        widget={w}
        flash={flashWidgetId === w.id}
        quarantinedSeqs={quarantinedSeqs}
        chrome={chrome}
        fetching={Boolean(fetchingIds?.has(w.id)) || (fetching && Boolean(w.moduleId))}
        menuOpen={menuOpenId === w.id}
        // 20260921-102919: only a query-backed widget can be re-queried for a narrower range (R12).
        onBrush={onBrush && w.moduleId ? (r) => onBrush(w.id, { from: new Date(r.fromMs).toISOString(), to: new Date(r.toMs).toISOString() }) : undefined}
        onZoomOut={onZoomOut && w.override ? () => onZoomOut(w.id) : undefined}
        slug={slug}
        onEntityHover={setHighlightEntity}
        // 20260921-140000: CONTAINS, not equals. A topology or audit card holds many
        // entities; asking whether its one card-level entity matched dimmed the whole
        // card whenever any other card's chip was hovered.
        dimmed={highlightEntity !== null && !widgetEntityKeys(w).includes(highlightEntity)}
        sharedHoverMs={hoverMs}
        onHoverChange={setHoverMs}
        compact={density === 'compact' && !keepsOwnSize(cardLayout.sizeOf(w.id))}
        // 20260921-180000: what an empty card offers next. Ask Beacon needs nothing
        // from the page; widening does, which is why it is a prop.
        onWidenToIncident={onWidenToIncident}
        wideningWidens={wideningWidens}
        onAskBeacon={() => askBeaconAbout(w)}
        onRefreshWidget={onRefreshOne ? () => onRefreshOne(w.id) : onRefresh}
        menu={
          <WidgetMenu
            widget={w}
            slug={slug}
            incident={incident}
            onInfo={(returnFocus) => setInfo({ widgetId: w.id, returnFocus })}
            onRefresh={onRefreshOne ? () => onRefreshOne(w.id) : onRefresh}
            onExpand={() => setExpanded(w)}
            onZoomOut={onZoomOut ? () => onZoomOut(w.id) : undefined}
            onApplyRange={onApplyRange ? () => onApplyRange(w.id) : undefined}
            pin={pin}
            onHide={() => {
              if (info?.widgetId === w.id) closeInfo();
              cardLayout.noteCurated();
              hiddenApi.hide(w.id);
            }}
            onOpenChange={(open) => setMenuOpenId(open ? w.id : (cur) => (cur === w.id ? null : cur))}
          />
        }
      />
    ),
  });
  const artifactItem = (a: ArtifactVM): WallItem => ({
    id: `artifact-${a.artifactId}`,
    render: (chrome) => <ArtifactCard key={a.artifactId} artifact={a} chrome={chrome} />,
  });
  // Pinning, unpinning, hiding and showing a card are deliberate edits to this
  // viewer's wall, like a drag: a viewer who had never touched it owns it from
  // then on, so the next share is offered rather than applied over it
  // (`layoutAdoption.ts`'s `afterWallEdit`).
  const pinFor = (w: WidgetVM): { pinned: boolean; onPin?: () => void; onUnpin?: () => void } | undefined => {
    if (w.sourceSeq == null) return undefined;
    const seq = w.sourceSeq;
    if (w.pinned) {
      return onUnpin
        ? {
            pinned: true,
            onUnpin: () => {
              cardLayout.noteCurated();
              onUnpin(seq);
            },
          }
        : undefined;
    }
    return onPin
      ? {
          pinned: false,
          onPin: () => {
            cardLayout.noteCurated();
            onPin(seq);
          },
        }
      : undefined;
  };
  const visible = (list: WidgetVM[]): WidgetVM[] => list.filter((w) => !hiddenApi.hidden.has(w.id));
  const hiddenControl = (
    <HiddenControl
      hidden={hiddenApi.hidden}
      titles={titles}
      onShow={(id) => {
        cardLayout.noteCurated();
        hiddenApi.show(id);
      }}
      onShowAll={() => {
        cardLayout.noteCurated();
        hiddenApi.showAll();
      }}
    />
  );
  // 20260921-190000: the offer a NEWER share puts in front of a viewer who has
  // their own arrangement (`state/layoutAdoption.ts`'s `own` state) — never shown
  // to `unset`/`following` viewers, who adopt silently (`useSharedLayout.ts`).
  const layoutOffer = cardLayout.pendingShare ? (
    <div className="wr-layout-offer" role="status">
      <span>{cardLayout.pendingShare.sharedBy ? `${cardLayout.pendingShare.sharedBy} shared a new arrangement.` : 'A new arrangement was shared.'}</span>
      <button type="button" className="wr-layout-offer-btn" onClick={cardLayout.adopt}>
        Use it
      </button>
      <button type="button" className="wr-layout-offer-btn" onClick={cardLayout.keepMine}>
        Keep mine
      </button>
    </div>
  ) : null;
  // One right-aligned row for the canvas's own controls. It has to be a row of its
  // own (`flex-basis: 100%`) because `.wr-wall` is the card flexbox: a bare button
  // dropped in here becomes a flex ITEM and stretches to the height of the tallest
  // card beside it, which is what the first screenshot pass caught.
  //
  // `ids` is the wall's OWN sortable item set for whichever branch is calling this —
  // the same list `CanvasWall`'s `move` already prunes by — so "Share" publishes
  // exactly what this viewer's wall currently shows, artifacts included.
  const renderCanvasControls = (ids: readonly string[]): React.ReactElement => (
    <div className="wr-canvas-controlbar">
      {/* 20260921-180000: the wall packed tighter, for the long incident that has
          accumulated twenty cards. A preference, remembered for this viewer only
          and across every room they open. */}
      <button
        type="button"
        className="wr-toolbar-btn wr-density-toggle"
        aria-pressed={density === 'compact'}
        title={density === 'compact' ? 'Show the wall at full size' : 'Fit more cards on the wall'}
        onClick={toggleDensity}
      >
        {density === 'compact' ? 'Comfortable' : 'Compact'}
      </button>
      {/* 20260921-190000: the panel's first write control, and the first to
          consult `canWrite` — the server's own 403 is the real boundary either
          way, but a doomed button is worse than none (FR-034). */}
      {!isReadOnly && (
        <button type="button" className="wr-toolbar-btn wr-share-btn" disabled={cardLayout.sharing} onClick={() => void cardLayout.share(ids)}>
          {cardLayout.sharing ? 'Sharing…' : 'Share arrangement'}
        </button>
      )}
      {!isReadOnly && cardLayout.error && <span className="wr-layout-share-error">{cardLayout.error}</span>}
      {hiddenControl}
    </div>
  );

  // Sub-investigation mode (022): one member's dashboard + trail.
  if (sub) {
    // feature 024: name the investigator, never show the raw humanActorId.
    const who = attributionLabel(sub);
    // feature 115 (US3): everyone else's edge.* activity, cross-referenced
    // on this same focused view — excludes the diagnosis agent by
    // construction (otherInvestigators only reads edge.* events).
    const others = otherInvestigators(events, sub.humanActorId);
    const subWallItems = [...visible(sub.widgets).map((w) => widgetItem(w, pinFor(w))), ...sub.artifacts.map(artifactItem)];
    return (
      <main className="wr-canvas" ref={canvasRef}>
        {/* Design revision 2026-09-03: the sub-investigation's own line (who,
            artifact count, the back control) sits at the end of the tab strip
            rather than on a header row of its own. */}
        <IncidentSubTabs
          slug={slug}
          incident={incident}
          active="canvas"
          trailing={
            <>
              <SectionLabel>Sub-investigation · {who}</SectionLabel>
              {/* feature 115 (US2): visible BEFORE any scrolling — the immediate
                  indicator the reported gap asked for. Present only when there's
                  something to show (SC-003: no misleading "0 artifacts" badge). */}
              {sub.artifacts.length > 0 && (
                <span className="wr-canvas-count">
                  {sub.artifacts.length} artifact{sub.artifacts.length === 1 ? '' : 's'} shared
                </span>
              )}
              {/* Feature 031 US4: the shared back control, always top-right. */}
              <BackButton onBack={onExitSub} label="Back to the shared canvas" />
            </>
          }
        />
        <div className="wr-canvas-split">
          <div className="wr-wall-col">
            <CanvasWall
              density={density}
              layout={cardLayout}
              items={subWallItems}
              before={
                <>
                  {renderCanvasControls(subWallItems.map((i) => i.id))}
                  {layoutOffer}
                  {sub.widgets.length === 0 ? (
                    <div className="wr-wall-empty">
                      <div>
                        No dashboard yet.
                        <small>Widgets their agent shares in this room show up here.</small>
                      </div>
                    </div>
                  ) : null}
                </>
              }
            >
              <SubInvestigationTrail sub={sub} />
              <OtherInvestigatorsSection groups={others} />
            </CanvasWall>
          </div>
          {infoDocked}
        </div>
        {infoOverlay}
        {expandOverlay}
      </main>
    );
  }

  // A widget being BUILT (agent.widget.requested — fired before it becomes a
  // projected widget) already counts as content, so the "Canvas is empty"
  // placeholder clears the moment the first widget starts (031 follow-up).
  const building = events.some((e) => e.type === 'agent.widget.requested' || e.type === 'agent.widget.executed');
  const hasContent = widgets.length > 0 || artifacts.length > 0 || pinnedWidgets.length > 0 || building;
  const total = widgets.length + pinnedWidgets.length;
  const mainWallItems = [
    ...visible(widgets).map((w) => widgetItem(w)),
    ...visible(pinnedWidgets).map((w) => widgetItem(w, pinFor(w))),
    ...artifacts.map(artifactItem),
  ];
  return (
    <main className="wr-canvas" ref={canvasRef}>
      {/* Design revision 2026-09-03: the canvas note and the widget count ride
          the tab strip's right end; the canvas used to open with two header
          rows of its own (this note, then the main-context line) under the
          tabs. The main context now lives entirely on the Context tab, whose
          tab badge and the header's "waiting on you" chip carry the signal. */}
      <IncidentSubTabs
        slug={slug}
        incident={incident}
        active="canvas"
        trailing={
          <>
            <span className="wr-canvas-sub" data-testid="canvas-byline">
              {canvasByline(widgets.length, pinnedWidgets.length)}
            </span>
            {hasContent && (
              <span className="wr-canvas-count">
                {total} widget{total === 1 ? '' : 's'}
                {pinnedWidgets.length > 0 ? ` · ${pinnedWidgets.length} pinned` : ''}
              </span>
            )}
          </>
        }
      />
      {subNotice && <div className="wr-sub-notice">{subNotice}</div>}
      <div className="wr-canvas-split">
      <div className="wr-wall-col">
      <CanvasWall
        density={density}
        layout={cardLayout}
        items={mainWallItems}
        before={
          <>
            {toolbar}
            {renderCanvasControls(mainWallItems.map((i) => i.id))}
            {layoutOffer}
            {extra}
            {!hasContent && (
              <div className="wr-wall-empty">
                {/* Feature 048 — the empty canvas IS the onboarding surface: it used
                    to just describe what would eventually happen while the one
                    action that makes it happen sat in a collapsed drawer on the
                    other side of the screen. Same handler as the header's button;
                    once an investigation starts this becomes a status line instead
                    of disappearing outright, so the empty wall still explains
                    itself. */}
                <div>
                  <div className="wr-wall-empty-title">
                    {/* 2026-09-28: a room whose only content is a suggestion
                        (the Suggestions section below) has no widgets yet,
                        which is not the same as nothing at all. */}
                    {archived && investigation === 'idle'
                      ? 'This incident is archived.'
                      : events.some((e) => e.type === 'remediation.proposed' || e.type === 'edge.action.proposed')
                        ? 'No widgets yet.'
                        : 'Nothing here yet.'}
                  </div>
                  {archived && investigation === 'idle' ? (
                    // #1132: a skipped guided demo lands here — say what happened
                    // and what to do next instead of offering a CTA on a closed room.
                    <small>
                      {events.some((e) => e.type === 'demo.marked' && isPracticeMarkerPayload(e.payload))
                        ? 'This demo has ended. Start another from Demo on the Incidents page.'
                        : events.some((e) => e.type === 'demo.marked')
                          ? `The guided demo was skipped or finished. Replay it from Home to watch ${AGENT_NAME} investigate.`
                          : 'Declare a new incident to start an investigation.'}
                    </small>
                  ) : (
                    <small>Start the investigation and {AGENT_NAME} adds widgets here as it works.</small>
                  )}
                  {investigation === 'idle' && !archived && (
                    <div className="wr-wall-empty-cta">
                      {/* FR-027: the empty canvas has room for the suspicion
                          line, so the field is open from the start here. */}
                      <StartInvestigation onStart={onStart} variant="primary" label="▶ Start investigation" defaultOpen />
                      {startError && (
                        <div className="wr-start-error" role="alert">
                          {startError}
                        </div>
                      )}
                    </div>
                  )}
                  {investigation === 'running' && (
                    <div className="wr-wall-empty-status">
                      <AgentMark /> Agent investigating…
                    </div>
                  )}
                  {investigation === 'concluded' && (
                    <div className="wr-wall-empty-status">✓ Investigation complete</div>
                  )}
                  {investigation === 'gaveup' && (
                    // #1304: honest ending + the retry the header also offers.
                    <div className="wr-wall-empty-cta">
                      <div className="wr-wall-empty-status">
                        Investigation ended — no root cause found.
                      </div>
                      <StartInvestigation onStart={onStart} variant="outline" label="↻ Investigate again" />
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        }
      >
        {/* 2026-09-28: every suggestion the room holds, with the one control
            that records it as applied outside Landfall. Here whether or not
            Beacon ever ran; it used to exist only as the footer of Beacon's
            Remediation widget. A read-only viewer sees it without the control. */}
        <SuggestionsCard
          events={events}
          incidentOpen={incidentOpen ?? true}
          onMarkApplied={isReadOnly ? undefined : onMarkApplied}
          flash={flashWidgetId === SUGGESTIONS_SECTION_ID}
        />
        <HypothesisCard events={events} />
        <AgentActivityCard events={events} investigation={investigation} />
      </CanvasWall>
      </div>
      {infoDocked}
      </div>
      {infoOverlay}
      {expandOverlay}
    </main>
  );
}
