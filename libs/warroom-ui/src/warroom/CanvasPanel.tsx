// The right canvas column: the agent-built widget wall plus the hypothesis
// card and the live agent-activity lane, all folded from real timeline events.
//
// specs/20261018-ui-overhaul (T038, T039, T043): the canvas stopped repeating
// itself. The empty state is one line (Start investigation lives in the header
// only), the helper byline is gone (the widget count is a badge on the Canvas
// tab), the time window and refresh ride the tab strip as one chip (only once a
// live widget exists), the density, share and hidden-widget controls fold into
// one ⋯ menu, and the "alert recovered" line that lived on the retired Status
// tab is a Notice at the top of the wall.
//
// Where that ⋯ menu lives (`canvasMenuPlacement`): in the strip's trailing slot, except on a
// phone (the room is one pane) while the canvas has no toolbar, when the strip would be a row
// holding nothing but the menu. The menu then goes to the store (`canvasMenu`) and the pane
// switch's More shows it, where the phone already has controls.
import React, { useEffect } from 'react';
import { AgentMark, Card, Chip, SectionLabel, BackButton, Menu, Modal, SidePanel, useElementWidth, type MenuItemSpec } from '../ds';
import { WidgetCard, WidgetBody, ArtifactCard, widgetEntityKeys, type WidgetVM, type ArtifactVM } from '../widgets';
import { WidgetMenu } from '../widgets/WidgetMenu';
import { WidgetInfoBody } from '../widgets/WidgetInfoPanel';
import type { IncidentEvent } from '../api/incidents';
import { AGENT_NAME, fmtTime } from '../lib/format';
import { attributionLabel } from '../lib/attribution';
import { isNote } from '../lib/findings';
import { IncidentSubTabs } from '../shared/IncidentSubTabs';
import { useWarroomStore } from './state/warroomStore';
import { roomLayoutMode } from './roomLayout';
import { keepsOwnSize, loadDensity, saveDensity, type CanvasDensity } from './state/canvasDensity';
import { useSharedLayout } from './hooks/useSharedLayout';
import { warRoomHost } from '../host';
import { askBeaconAbout } from '../widgets/WidgetMenu';
import { otherInvestigators, type OtherInvestigatorGroup } from './otherInvestigators';
import { CanvasWall, type WallItem } from './CanvasWall';
import { SuggestionsCard } from './SuggestionsCard';
import { RecoveredAlertNotice } from './RecoveredAlertNotice';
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
  /** Where the investigation stands. specs/20261018-ui-overhaul (T038): the empty
   * canvas no longer offers "Start investigation" (the header holds the one copy);
   * it still says a run is under way or ended, and offers the retry after a give-up. */
  investigation: 'idle' | 'running' | 'concluded' | 'gaveup';
  /** Feature 20260921-101054 (FR-027): `{ focus }` when a suspicion was
   * typed; a method signature so a `() => void` page handler still fits. */
  onStart(input?: StartInput): void;
  /** #1132: the incident is archived — the empty state must explain that
   * instead of offering "Start investigation" as the next step. */
  archived?: boolean;
  /** #1031: mirrors WarRoomHeader's startError — same handler, same refusal. */
  startError?: string | null;
  /**
   * Show "Start investigation" in the empty canvas. Off everywhere by default: the
   * header holds the one copy (FR-015). A host whose header has no room for it (a
   * phone, where the header is a state pill and a menu) turns this on so the
   * action is on the screen exactly once there too.
   */
  startInEmptyState?: boolean;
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
  /** 20260904-130050: the window + live control. Since specs/20261018-ui-overhaul (T039)
   * it renders in the tab strip's trailing slot, not in the wall, and renders itself
   * as nothing until a live widget exists. */
  toolbar?: React.ReactNode;
  /**
   * Whether `toolbar` draws anything (the hosts' `liveCount > 0`: it draws nothing until a live
   * widget exists). On a phone, with nothing in the toolbar, the strip would hold only the ⋯
   * menu, so the menu moves to the pane switch's More instead (`canvasMenuPlacement`). Absent
   * means it may draw, so the menu stays in the strip.
   */
  toolbarShown?: boolean;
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
   * `warRoomHost().canWrite === false`. Gates Share arrangement, pin and unpin,
   * "Investigate again" and Mark applied: every control here that writes. A
   * viewer's own wall edits (hide, show, move) are local and stay.
   */
  readOnly?: boolean;
}

/**
 * The canvas's ⋯ menu (specs/20261018-ui-overhaul, T039): the three controls that used
 * to be a row of buttons inside the wall. Pure so the items can be asserted without
 * opening a menu (this repo renders to strings and never clicks).
 *
 *  - density: one item that says what choosing it does,
 *  - Share arrangement: absent for a viewer who may not write (not disabled, absent),
 *  - hidden widgets: one "Show" item per hidden card, then "Show all" when there are several.
 */
export interface CanvasMenuInput {
  density: CanvasDensity;
  onDensity: () => void;
  /** Absent for a read-only viewer. */
  share?: { sharing: boolean; onShare: () => void };
  hidden: ReadonlyArray<{ id: string; title: string }>;
  onShow: (id: string) => void;
  onShowAll: () => void;
}

export function canvasMenuItems({ density, onDensity, share, hidden, onShow, onShowAll }: CanvasMenuInput): MenuItemSpec[] {
  const items: MenuItemSpec[] = [
    { id: 'density', label: density === 'compact' ? 'Show the wall at full size' : 'Fit more cards on the wall', onSelect: onDensity },
  ];
  if (share) items.push({ id: 'share', label: share.sharing ? 'Sharing…' : 'Share arrangement', disabled: share.sharing, onSelect: share.onShare });
  hidden.forEach((h, i) => items.push({ id: `show-${h.id}`, label: `Show ${h.title}`, separatorBefore: i === 0, onSelect: () => onShow(h.id) }));
  if (hidden.length > 1) items.push({ id: 'show-all', label: `Show all ${hidden.length} hidden widgets`, onSelect: onShowAll });
  return items;
}

/**
 * Where the canvas's ⋯ menu lives. In the tab strip's trailing slot, where it sits beside the
 * toolbar, unless the room is one pane (a phone) and the toolbar draws nothing: the strip would
 * then be a row holding only the menu, so the menu goes to the pane switch's More. Pure, so the
 * rule is stated without rendering.
 */
export function canvasMenuPlacement({ onePane, toolbarShown }: { onePane: boolean; toolbarShown: boolean }): 'strip' | 'more' {
  return onePane && !toolbarShown ? 'more' : 'strip';
}

function CanvasMenu({ items, hiddenCount }: { items: MenuItemSpec[]; hiddenCount: number }): React.ReactElement {
  return (
    <span className="wr-canvas-menu" data-testid={hiddenCount > 0 ? 'hidden-control' : 'canvas-menu'}>
      <Menu
        label="Canvas options"
        triggerLabel={hiddenCount > 0 ? `Canvas options, ${hiddenCount} hidden widget${hiddenCount === 1 ? '' : 's'}` : 'Canvas options'}
        triggerClassName="wr-canvas-menu-btn"
        triggerAttrs={hiddenCount > 0 ? { 'data-hidden-count': String(hiddenCount) } : undefined}
        items={items}
      >
        ⋯
        {hiddenCount > 0 && <span className="wr-canvas-menu-count">{hiddenCount}</span>}
      </Menu>
    </span>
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
  startInEmptyState = false,
  quarantinedSeqs,
  pinnedWidgets = [],
  onPin,
  onUnpin,
  incidentOpen,
  onMarkApplied,
  subNotice = null,
  toolbar = null,
  toolbarShown = true,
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
  const onePane = roomLayoutMode(useWarroomStore((s) => s.roomWidth)) === 'one-pane';
  const setCanvasMenu = useWarroomStore((s) => s.setCanvasMenu);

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
  // T039: the tab strip's controls shed words on a narrow canvas (see warroom.css, `data-size`).
  // Unmeasured (0, a string render) draws the full chip.
  const canvasSize = canvasWidth > 0 && canvasWidth < 520 ? 'xs' : canvasWidth > 0 && canvasWidth < 640 ? 'sm' : undefined;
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
    // Pinning is a `widget.pinned` event on the shared timeline: a write, so a viewer is not offered it.
    if (w.sourceSeq == null || isReadOnly) return undefined;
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
  // The hidden widgets still on this canvas (an id whose widget left is stale), for the ⋯ menu.
  const hiddenList = [...hiddenApi.hidden].filter((id) => titles.has(id)).map((id) => ({ id, title: titles.get(id) ?? id }));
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
  // The canvas's own controls, folded into ONE ⋯ menu in the tab strip (T039). They used to be
  // a row inside the wall, which scrolled away and, being a child of the card flexbox, stretched
  // like a card. Outside the wall they stay reachable.
  //
  // `ids` is the wall's OWN sortable item set for whichever branch is calling this —
  // the same list `CanvasWall`'s `move` already prunes by — so "Share" publishes
  // exactly what this viewer's wall currently shows, artifacts included.
  const buildCanvasMenu = (ids: readonly string[]): { items: MenuItemSpec[]; hiddenCount: number } | null => {
    if (ids.length === 0 && hiddenList.length === 0) return null; // nothing to arrange
    const items = canvasMenuItems({
      density,
      // 20260921-180000: the wall packed tighter, for the long incident that has
      // accumulated twenty cards. A preference, remembered for this viewer only
      // and across every room they open.
      onDensity: toggleDensity,
      // 20260921-190000: the panel's first write control, and the first to
      // consult `canWrite` — the server's own 403 is the real boundary either
      // way, but a doomed item is worse than none (FR-034).
      share: isReadOnly ? undefined : { sharing: cardLayout.sharing, onShare: () => void cardLayout.share(ids) },
      hidden: hiddenList,
      onShow: (id) => {
        cardLayout.noteCurated();
        hiddenApi.show(id);
      },
      onShowAll: () => {
        cardLayout.noteCurated();
        hiddenApi.showAll();
      },
    });
    return { items, hiddenCount: hiddenList.length };
  };
  const renderCanvasMenu = (ids: readonly string[]): React.ReactElement | null => {
    const menu = buildCanvasMenu(ids);
    return menu ? <CanvasMenu items={menu.items} hiddenCount={menu.hiddenCount} /> : null;
  };
  // The shared canvas (not a sub-investigation) is what the pane switch's More can hold the menu of.
  const mainWallItems = [
    ...visible(widgets).map((w) => widgetItem(w)),
    ...visible(pinnedWidgets).map((w) => widgetItem(w, pinFor(w))),
    ...artifacts.map(artifactItem),
  ];
  const mainWallIds = mainWallItems.map((i) => i.id);
  const menuInMore = !sub && canvasMenuPlacement({ onePane, toolbarShown }) === 'more';
  const menuForMore = menuInMore ? buildCanvasMenu(mainWallIds) : null;
  // Published to the store for the pane switch. The items close over this render's state, so the
  // store gets thin wrappers that call the newest ones, and it is rewritten only when what the
  // menu SAYS changes (its ids, words, enabled state, hidden count), not on every render.
  const menuRef = React.useRef(menuForMore);
  menuRef.current = menuForMore;
  const menuKey = menuForMore ? JSON.stringify([menuForMore.hiddenCount, menuForMore.items.map((i) => [i.id, i.label, Boolean(i.disabled)])]) : '';
  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return undefined;
    setCanvasMenu({
      hiddenCount: menu.hiddenCount,
      items: menu.items.map((i) => ({ ...i, onSelect: () => menuRef.current?.items.find((x) => x.id === i.id)?.onSelect() })),
    });
    return () => setCanvasMenu(null);
  }, [menuKey, setCanvasMenu]);
  const layoutError =
    !isReadOnly && cardLayout.error ? (
      <div className="wr-layout-share-error" role="alert">
        {cardLayout.error}
      </div>
    ) : null;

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
      <main className="wr-canvas" ref={canvasRef} data-size={canvasSize}>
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
              {renderCanvasMenu(subWallItems.map((i) => i.id))}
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
                  {layoutError}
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
  return (
    <main className="wr-canvas" ref={canvasRef} data-size={canvasSize}>
      {/* Design revision 2026-09-03 (and T039, specs/20261018-ui-overhaul): the tab
          strip's right end carries the canvas's controls and nothing else: the
          time window chip and refresh (rendered by the page's toolbar, which draws
          nothing until a live widget exists) and the ⋯ menu. The widget count is
          a badge on the Canvas tab; the helper byline is gone. The main context
          lives entirely on the Context tab, whose badge and the header's "waiting
          on you" chip carry the signal. */}
      <IncidentSubTabs
        slug={slug}
        incident={incident}
        active="canvas"
        canvasCount={total}
        trailing={
          <>
            {toolbar}
            {menuInMore ? null : renderCanvasMenu(mainWallIds)}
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
            <RecoveredAlertNotice events={events} open={!archived && (incidentOpen ?? true)} />
            {layoutError}
            {layoutOffer}
            {extra}
            {!hasContent && (
              <div className="wr-wall-empty">
                {/* T038: the empty canvas is one line. Starting the investigation is the
                    header's job (FR-015: each action once on a screen); this surface used
                    to repeat the button, its suspicion field and an instruction. */}
                <div>
                  {archived && investigation === 'idle' ? (
                    <>
                      <div className="wr-wall-empty-title">This incident is archived.</div>
                      {/* #1132: a skipped guided demo lands here — say what happened
                          and what to do next instead of offering a CTA on a closed room. */}
                      <small>
                        {events.some((e) => e.type === 'demo.marked' && isPracticeMarkerPayload(e.payload))
                          ? 'Demo ended. Start another from Demo on the Incidents page.'
                          : events.some((e) => e.type === 'demo.marked')
                            ? 'Demo ended. Replay it from Home.'
                            : 'Declare a new incident to start an investigation.'}
                      </small>
                    </>
                  ) : (
                    <div className="wr-wall-empty-title">No widgets yet. {AGENT_NAME} adds them as it works.</div>
                  )}
                  {investigation === 'idle' && !archived && !isReadOnly && startInEmptyState && (
                    <div className="wr-wall-empty-cta">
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
                    // #1304: honest ending + the retry. The header offers it inside its ⋯
                    // menu, so this is the visible copy, on the surface that is empty.
                    <div className="wr-wall-empty-cta">
                      <div className="wr-wall-empty-status">
                        Investigation ended. No root cause found.
                      </div>
                      {!isReadOnly && <StartInvestigation onStart={onStart} variant="outline" label="↻ Investigate again" />}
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
