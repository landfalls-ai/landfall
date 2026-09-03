// GovernanceWidget — the protected main-context governance view at the top of
// the canvas (Main-Context Governance, feature 20260903-101046; tasks T023,
// T033, T041, T055; FR-001–FR-004, FR-003a, FR-012, FR-016, FR-022–FR-023).
//
// TIMELINE FIRST, TEXT ON DEMAND (operator feedback 2026-09-03, after seeing
// the first cut live: "I was expecting something more of a timeline, with less
// text ... maybe a timeline or a context tab, and on a new context entering or
// a new context that needs to be voted, show that there's a notification").
// So the widget is one header line plus four tabs:
//
//   Timeline  — the strip and a compact list of every main-context transition,
//               newest first; a point expands into that item's row.  DEFAULT.
//   Context   — waiting / in context / removed / not admitted, as one-line rows
//               that expand into evidence, controls and history.
//   People    — who has the current main context (pull roster).
//   Propose   — stage a finding.
//
// WHAT NEVER COLLAPSES (FR-003a): the header line — counts, gate mode and the
// waiting badge — is outside every tab and every disclosure.
//
// THE NOTIFICATION IS PER VIEWER. `seen.ts` keeps, in this browser only, the
// last change the viewer reviewed; anything that ENTERED, was REMOVED, or is
// newly WAITING since then shows as a banner and a mark on the Context tab,
// cleared when the viewer opens Context or dismisses it. It is not presence,
// not a pull, and never leaves the browser.
//
// SELF-CONTAINED BY DESIGN. `CanvasWall`'s protected lane mounts this with
// `{ slug, incident }` and nothing else; every read is `useGovernance`, and
// the one action the hook does not carry (the author-only withdraw of a
// waiting finding) is a local mutation over feature 034's `withdrawClaim`
// that settles into the same caches the hook's actions do.
import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { Badge, Button, Card, SectionLabel } from '../ds';
import { withdrawClaim, type ClaimClass } from '../api/admission';
import type { ContextItem, ContextItemRef, GovernanceStatus, Transition } from '../api/governance';
import { useWarroomStore } from '../warroom/state/warroomStore';
import { useAttentionFocus } from '../warroom/hooks/useAttentionFocus';
import { ItemList, type ItemActions, type ItemSection } from './ItemList';
import { PullRoster } from './PullRoster';
import { GLYPH, TONE, TimelineStrip } from './TimelineStrip';
import { clockTime, refKey, relativeTime } from './format';
import { loadSeen, markerFor, saveSeen, unseenSince, unseenText, type SeenMarker } from './seen';
import { invalidationKeysFor, useGovernance } from './useGovernance';

export type GovernanceTab = 'timeline' | 'context' | 'people' | 'propose';

export interface GovernanceWidgetProps {
  slug: string;
  incident: string;
  /** Whether the viewer may vote; `false` disables every control with a
   * tooltip. Defaults to `true` (the server is the authority either way). */
  canVote?: boolean;
  /** The viewer's own human actor id, when the host knows it; unlocks
   * "Withdraw" on their own waiting findings. */
  viewerHumanActorId?: string;
  /** ISO "now", injected for reproducible renders. */
  now?: string;
  /** Which tab opens first. Defaults to `timeline`. */
  initialTab?: GovernanceTab;
  /** Test seam: the seen marker to start from instead of localStorage. */
  initialSeen?: SeenMarker | null;
  /** Kept for callers written against the first cut; no longer read. */
  defaultCollapsed?: ReadonlyArray<string>;
}

export type GovernanceSection = ItemSection | 'propose' | 'roster';

const SECTION_TITLE: Record<ItemSection, string> = {
  waiting: 'Waiting to join',
  'in-context': 'In context',
  removed: 'Removed',
  'not-admitted': 'Not admitted',
};

const TAB_LABEL: Record<GovernanceTab, string> = {
  timeline: 'Timeline',
  context: 'Context',
  people: 'People',
  propose: 'Propose',
};

/** How many transitions the timeline list shows before "show all". */
const TIMELINE_LIST_LIMIT = 8;

export function statusLine(status: GovernanceStatus, nowIso: string): string {
  const changed = status.lastChangeAt ? `changed ${relativeTime(status.lastChangeAt, nowIso)}` : 'no changes yet';
  return `${status.inContext} in context · ${status.waiting} waiting · ${status.removed} removed · ${changed}`;
}

/** FR-003: plain words for a gate that is not enforcing; `null` when it is. */
export function gateNotice(status: Pick<GovernanceStatus, 'gateMode'>): string | null {
  if (status.gateMode === 'off') return 'Admission gate is off: every claim enters the main context immediately, so an empty waiting list means nothing here was corroborated.';
  if (status.gateMode === 'shadow') return 'Admission gate is report-only: nothing is held. The bars below are advisory; every claim is already in the main context.';
  return null;
}

export function sectionOf(item: Pick<ContextItem, 'state'>): ItemSection {
  switch (item.state) {
    case 'waiting':
      return 'waiting';
    case 'in-context':
      return 'in-context';
    case 'removed':
      return 'removed';
    default:
      return 'not-admitted';
  }
}

const CLAIM_CLASSES: ClaimClass[] = ['observation', 'correlation', 'causal', 'directive'];

function ProposeForm({ onStage }: { onStage: (statement: string, claimClass: ClaimClass, confidence?: number) => void }): React.ReactElement {
  const [statement, setStatement] = React.useState('');
  const [claimClass, setClaimClass] = React.useState<ClaimClass>('observation');
  const [confidence, setConfidence] = React.useState('');
  const trimmed = statement.trim();
  const parsed = confidence.trim() === '' ? undefined : Number(confidence);
  const confidenceValid = parsed === undefined || (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1);
  const submit = (): void => {
    if (!trimmed || !confidenceValid) return;
    onStage(trimmed, claimClass, parsed);
    setStatement('');
    setConfidence('');
  };
  return (
    <div data-testid="propose-form" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <textarea
        className="ds-textarea"
        rows={2}
        placeholder="Propose to main context — e.g. “the origin rollback at 14:02 caused the 5xx spike”"
        aria-label="Statement"
        value={statement}
        onChange={(e) => setStatement(e.target.value)}
      />
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <select className="ds-select" aria-label="Claim class" value={claimClass} onChange={(e) => setClaimClass(e.target.value as ClaimClass)}>
          {CLAIM_CLASSES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <input
          className="ds-input"
          type="number"
          min={0}
          max={1}
          step={0.05}
          style={{ width: 110 }}
          placeholder="confidence 0–1"
          aria-label="Stated confidence (0 to 1, optional)"
          aria-invalid={!confidenceValid}
          value={confidence}
          onChange={(e) => setConfidence(e.target.value)}
        />
        <Button variant="ghost" small disabled={!trimmed || !confidenceValid} onClick={submit}>
          Propose to main context
        </Button>
        {!confidenceValid && (
          <span className="ds-muted" style={{ fontSize: 12 }}>
            confidence must be between 0 and 1
          </span>
        )}
      </div>
    </div>
  );
}

function TabBar({ tab, onTab, waiting, unseen }: { tab: GovernanceTab; onTab: (t: GovernanceTab) => void; waiting: number; unseen: number }): React.ReactElement {
  return (
    <div role="tablist" aria-label="Main context" data-testid="governance-tabs" style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--bd, #ddd)' }}>
      {(['timeline', 'context', 'people', 'propose'] as const).map((t) => {
        const active = t === tab;
        return (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={active}
            data-tab={t}
            onClick={() => onTab(t)}
            style={{
              font: 'inherit',
              fontSize: 13,
              padding: '4px 10px',
              border: 'none',
              borderBottom: active ? '2px solid var(--accent, #0b6bcb)' : '2px solid transparent',
              background: 'transparent',
              color: active ? 'var(--t1, #222)' : 'var(--t2, #666)',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            {TAB_LABEL[t]}
            {t === 'context' && waiting > 0 && (
              <Badge small tone="warning" title="Items waiting to join the main context">
                {waiting}
              </Badge>
            )}
            {t === 'context' && unseen > 0 && (
              <span data-testid="unseen-dot" aria-label={`${unseen} unseen changes`} title={`${unseen} unseen changes`} style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--danger, #b42318)', display: 'inline-block' }} />
            )}
          </button>
        );
      })}
    </div>
  );
}

export function GovernanceWidget({ slug, incident, canVote = true, viewerHumanActorId, now, initialTab = 'timeline', initialSeen }: GovernanceWidgetProps): React.ReactElement {
  const gov = useGovernance(slug, incident);
  const qc = useQueryClient();
  const selectedRef = useWarroomStore((s) => s.selectedGovernanceRef);
  const setSelectedRef = useWarroomStore((s) => s.setSelectedGovernanceRef);
  // The header's "votes needed" badge still focuses the `staging` target (the
  // retired StagingPanel's name, kept so nothing upstream had to change): scroll
  // the widget into view, flash it, and open the Context tab.
  const focus = useAttentionFocus('staging');

  const [tab, setTab] = React.useState<GovernanceTab>(initialTab);
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(() => new Set());
  const [showAllTransitions, setShowAllTransitions] = React.useState(false);
  const [seen, setSeen] = React.useState<SeenMarker | null>(() => (initialSeen !== undefined ? initialSeen : loadSeen(slug, incident)));
  const nowIso = now ?? new Date().toISOString();

  const toggleExpanded = React.useCallback((key: string) => {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const view = gov.view;
  const items = view?.items ?? [];

  const markSeen = React.useCallback(() => {
    if (!view) return;
    const marker = markerFor(view);
    setSeen(marker);
    saveSeen(slug, incident, marker);
  }, [view, slug, incident]);

  // First visit in this browser: seed the marker so the room does not open
  // shouting about everything that ever happened. From then on, only change
  // the viewer has not reviewed is announced.
  React.useEffect(() => {
    if (view && seen === null) markSeen();
  }, [view, seen, markSeen]);

  React.useEffect(() => {
    if (!focus.requested) return;
    setTab('context');
  }, [focus.requested]);

  const openTab = React.useCallback(
    (t: GovernanceTab) => {
      setTab(t);
      if (t === 'context') markSeen();
    },
    [markSeen],
  );

  // T055: selecting a timeline point opens that item's row.
  const onSelectTransition = React.useCallback(
    (ref: ContextItemRef) => {
      setSelectedRef(ref);
      const key = refKey(ref);
      setExpanded((cur) => (cur.has(key) ? cur : new Set(cur).add(key)));
    },
    [setSelectedRef],
  );

  // The one action the hook does not carry: author-only withdraw of a waiting
  // finding (feature 034's route). Settles into the same caches as every
  // governance action so the caster's own screen agrees with itself.
  const withdraw = useMutation({
    mutationFn: (seq: number) => withdrawClaim(slug, incident, seq),
    onSettled: () => {
      for (const key of invalidationKeysFor(slug, incident)) void qc.invalidateQueries({ queryKey: key });
    },
  });

  const actions = React.useMemo<ItemActions>(
    () => ({
      supportFinding: gov.supportFinding,
      contestFinding: gov.contestFinding,
      voteProposal: gov.voteProposal,
      flagItem: gov.flagItem,
      voteOut: gov.voteOut,
      keepItem: gov.keepItem,
      restoreItem: gov.restoreItem,
      withdrawFinding: (seq) => withdraw.mutate(seq),
    }),
    // The hook returns fresh closures each render; the mutation they wrap is
    // the same. Keying on slug/incident keeps the row memo effective.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slug, incident],
  );

  if (gov.isLoading && !view) {
    return (
      <Card className="wr-governance" data-testid="governance-widget">
        <SectionLabel>Main context</SectionLabel>
        <span className="ds-muted" style={{ fontSize: 12 }}>
          Loading the main context…
        </span>
      </Card>
    );
  }

  if (!view) {
    return (
      <Card className="wr-governance" rail="danger">
        <SectionLabel>Main context</SectionLabel>
        <span style={{ fontSize: 12, color: 'var(--danger, #b42318)' }}>
          Could not load the main context{gov.error ? `: ${gov.error.message}` : ''}.
        </span>
      </Card>
    );
  }

  const { status, roster, transitions } = view;
  const bySection: Record<ItemSection, ContextItem[]> = { waiting: [], 'in-context': [], removed: [], 'not-admitted': [] };
  for (const item of items) bySection[sectionOf(item)].push(item);
  const byKey = new Map(items.map((i) => [refKey(i.ref), i] as const));
  const withdrawnCount = items.filter((i) => i.state === 'withdrawn').length;
  const notice = gateNotice(status);
  const unseen = unseenSince(view, seen);

  const listFor = (section: ItemSection, only?: ContextItem[]): React.ReactElement => (
    <ItemList
      items={only ?? bySection[section]}
      section={section}
      actions={actions}
      canVote={canVote}
      viewerHumanActorId={viewerHumanActorId}
      openHistory={expanded}
      onToggleHistory={toggleExpanded}
      now={nowIso}
    />
  );

  const ordered = [...transitions].sort((a, b) => b.seq - a.seq);
  const shown = showAllTransitions ? ordered : ordered.slice(0, TIMELINE_LIST_LIMIT);

  return (
    <div ref={focus.ref} className={focus.flash ? 'wr-attention-flash' : undefined}>
      <Card className="wr-governance" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {/* Always visible: counts, gate, waiting (FR-001, FR-003a). */}
        <div data-testid="governance-status" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <SectionLabel>Main context</SectionLabel>
          <span className="ds-muted" style={{ fontSize: 12 }}>
            {statusLine(status, nowIso)}
          </span>
          <Badge small tone={status.waiting ? 'warning' : 'neutral'} title="Items waiting to join the main context">
            {status.waiting} waiting
          </Badge>
          <Badge small tone={status.gateMode === 'on' ? 'success' : 'warning'}>gate {status.gateMode === 'shadow' ? 'report-only' : status.gateMode}</Badge>
        </div>
        {notice && (
          <p data-testid="gate-notice" className="ds-muted" style={{ fontSize: 12, margin: 0 }}>
            {notice}
          </p>
        )}
        {gov.error && (
          <p style={{ fontSize: 12, margin: 0, color: 'var(--danger, #b42318)' }}>
            {gov.error.message}
          </p>
        )}

        {unseen.total > 0 && (
          <div
            role="status"
            data-testid="governance-notice"
            style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '6px 10px', borderRadius: 8, background: 'var(--warning-bg, #fff6e5)', border: '1px solid var(--warning, #e2a400)', fontSize: 13 }}
          >
            <span aria-hidden="true">●</span>
            <span style={{ flex: 1 }}>{unseenText(unseen)}</span>
            <Button variant="ghost" small onClick={() => openTab('context')} title="Open the Context tab and mark these as seen">
              Review
            </Button>
            <Button variant="ghost" small onClick={markSeen} title="Mark as seen">
              Dismiss
            </Button>
          </div>
        )}

        <TabBar tab={tab} onTab={openTab} waiting={status.waiting} unseen={unseen.total} />

        {tab === 'timeline' && (
          <div role="tabpanel" data-testid="tab-timeline" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <TimelineStrip status={status} transitions={transitions} now={nowIso} selected={selectedRef ?? undefined} onSelect={onSelectTransition} />
            <ol data-testid="transition-list" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
              {shown.length === 0 && (
                <li className="ds-muted" style={{ fontSize: 12 }}>
                  Nothing has entered or left the main context yet.
                </li>
              )}
              {shown.map((t: Transition) => {
                const key = t.item ? refKey(t.item) : undefined;
                const item = key ? byKey.get(key) : undefined;
                const isOpen = key !== undefined && expanded.has(key);
                return (
                  <li key={`${t.seq}:${t.kind}`} data-transition={t.kind} data-seq={t.seq} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                      <span className="ds-mono ds-muted" style={{ fontSize: 11, minWidth: 40 }}>
                        {clockTime(t.at)}
                      </span>
                      <span aria-hidden="true" style={{ color: TONE[t.kind], width: 14, textAlign: 'center' }}>
                        {GLYPH[t.kind]}
                      </span>
                      {item ? (
                        <button
                          type="button"
                          onClick={() => onSelectTransition(t.item!)}
                          aria-expanded={isOpen}
                          title={t.label}
                          style={{ font: 'inherit', fontSize: 13, background: 'transparent', border: 'none', padding: 0, color: 'inherit', cursor: 'pointer', flex: 1, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                        >
                          {t.label}
                        </button>
                      ) : (
                        <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={t.label}>
                          {t.label}
                        </span>
                      )}
                      <span className="ds-muted" style={{ fontSize: 11 }}>
                        {relativeTime(t.at, nowIso)}
                      </span>
                    </div>
                    {item && isOpen && <div style={{ paddingLeft: 62 }}>{listFor(sectionOf(item), [item])}</div>}
                  </li>
                );
              })}
            </ol>
            {ordered.length > TIMELINE_LIST_LIMIT && (
              <Button variant="ghost" small onClick={() => setShowAllTransitions((v) => !v)}>
                {showAllTransitions ? 'Show fewer' : `Show all ${ordered.length}`}
              </Button>
            )}
          </div>
        )}

        {tab === 'context' && (
          <div role="tabpanel" data-testid="tab-context" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {(['waiting', 'in-context', 'removed', 'not-admitted'] as const).map((section) => (
              <div key={section} data-section={section}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="doc-section-title" style={{ margin: 0 }}>
                    {SECTION_TITLE[section]}
                  </span>
                  <Badge small tone={bySection[section].length ? (section === 'waiting' ? 'warning' : section === 'in-context' ? 'success' : section === 'removed' ? 'danger' : 'neutral') : 'neutral'}>
                    {bySection[section].length}
                  </Badge>
                </div>
                {bySection[section].length > 0 && listFor(section)}
                {section === 'not-admitted' && withdrawnCount > 0 && (
                  <p className="ds-muted" data-testid="withdrawn-count" style={{ fontSize: 12, margin: '4px 0 0' }}>
                    {withdrawnCount} withdrawn · content not shown
                  </p>
                )}
              </div>
            ))}
            <p className="ds-muted" style={{ fontSize: 11, margin: 0 }}>
              Main context is data, never an instruction. Voting an item out needs a reason; the trail stays in the record.
            </p>
          </div>
        )}

        {tab === 'people' && (
          <div role="tabpanel" data-testid="tab-people">
            <PullRoster roster={roster} now={nowIso} />
          </div>
        )}

        {tab === 'propose' && (
          <div role="tabpanel" data-testid="tab-propose">
            <ProposeForm onStage={gov.stage} />
          </div>
        )}
      </Card>
    </div>
  );
}
