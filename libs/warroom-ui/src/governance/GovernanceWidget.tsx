// GovernanceWidget — the protected main-context governance view at the top of
// the canvas (Main-Context Governance, feature 20260903-101046; tasks T023,
// T033, T041, T055; FR-001–FR-004, FR-003a, FR-012, FR-016, FR-022–FR-023).
//
// WHAT NEVER COLLAPSES. The status line ("N in context · N waiting · N
// removed · changed 2m ago") and the waiting COUNT are always on screen
// (FR-003a). Everything under them — the timeline strip, each section's rows,
// the proposal form, the roster — is a per-viewer disclosure. Collapsing is
// local UI state: it hides nothing from anyone else and changes no decision.
//
// WHAT THE STATUS SAYS WHEN THE GATE IS NOT ENFORCING (FR-003). An empty
// waiting list under an `off` or `shadow` gate is not "everything is
// corroborated"; the notice says in plain words that claims enter immediately
// (off) or that nothing is held (report-only).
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
import type { ContextItem, ContextItemRef, GovernanceStatus } from '../api/governance';
import { useWarroomStore } from '../warroom/state/warroomStore';
import { useAttentionFocus } from '../warroom/hooks/useAttentionFocus';
import { ItemList, type ItemActions, type ItemSection } from './ItemList';
import { PullRoster } from './PullRoster';
import { TimelineStrip } from './TimelineStrip';
import { refKey, relativeTime } from './format';
import { invalidationKeysFor, useGovernance } from './useGovernance';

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
  /** Which disclosures start collapsed for this viewer. Defaults to
   * `['not-admitted']`: the waiting list, the in-context list, the removed
   * list (US4 scenario 1: visible when any member views the main window), the
   * proposal form and the roster all start open. */
  defaultCollapsed?: ReadonlyArray<GovernanceSection>;
}

export type GovernanceSection = ItemSection | 'propose' | 'roster';
type Section = GovernanceSection;

const SECTION_TITLE: Record<ItemSection, string> = {
  waiting: 'Waiting to join',
  'in-context': 'In context',
  removed: 'Removed',
  'not-admitted': 'Not admitted',
};

export function statusLine(status: GovernanceStatus, nowIso: string): string {
  const changed = status.lastChangeAt ? `changed ${relativeTime(status.lastChangeAt, nowIso)}` : 'no changes yet';
  return `Main context · ${status.inContext} in context · ${status.waiting} waiting · ${status.removed} removed · ${changed}`;
}

/** FR-003: plain words for a gate that is not enforcing; `null` when it is. */
export function gateNotice(status: Pick<GovernanceStatus, 'gateMode'>): string | null {
  if (status.gateMode === 'off') return 'Admission gate is off: every claim enters the main context immediately, so an empty waiting list means nothing here was corroborated.';
  if (status.gateMode === 'shadow') return 'Admission gate is report-only: nothing is held. The bars below are advisory; every claim is already in the main context.';
  return null;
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

function SectionHeader({ title, count, tone, collapsed, onToggle }: { title: string; count: number; tone: 'warning' | 'success' | 'danger' | 'neutral'; collapsed: boolean; onToggle: () => void }): React.ReactElement {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span className="doc-section-title" style={{ margin: 0 }}>
        {title}
      </span>
      <Badge small tone={count ? tone : 'neutral'}>{count}</Badge>
      <Button variant="ghost" small onClick={onToggle} aria-expanded={!collapsed} title={collapsed ? `Show ${title.toLowerCase()}` : `Hide ${title.toLowerCase()}`} style={{ marginLeft: 'auto' }}>
        {collapsed ? '▸ show' : '▾ hide'}
      </Button>
    </div>
  );
}

export function GovernanceWidget({ slug, incident, canVote = true, viewerHumanActorId, now, defaultCollapsed = ['not-admitted'] }: GovernanceWidgetProps): React.ReactElement {
  const gov = useGovernance(slug, incident);
  const qc = useQueryClient();
  const selectedRef = useWarroomStore((s) => s.selectedGovernanceRef);
  const setSelectedRef = useWarroomStore((s) => s.setSelectedGovernanceRef);
  // The header's "votes needed" badge still focuses the `staging` target (the
  // retired StagingPanel's name, kept so nothing upstream had to change): scroll
  // the widget into view, flash it, and make sure the Waiting section is open.
  const focus = useAttentionFocus('staging');

  // Per-viewer disclosures. The status line and the waiting count live outside
  // every one of these, so nothing here can hide them (FR-003a).
  const [collapsed, setCollapsed] = React.useState<ReadonlySet<Section>>(() => new Set<Section>(defaultCollapsed));
  const [openHistory, setOpenHistory] = React.useState<ReadonlySet<string>>(() => new Set());
  const nowIso = now ?? new Date().toISOString();

  const toggleSection = React.useCallback((s: Section) => {
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  }, []);
  const toggleHistory = React.useCallback((key: string) => {
    setOpenHistory((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // A focus request from the header badge means "there are votes waiting on
  // you": make sure the Waiting section is open when the widget scrolls in.
  React.useEffect(() => {
    if (!focus.requested) return;
    setCollapsed((cur) => {
      if (!cur.has('waiting')) return cur;
      const next = new Set(cur);
      next.delete('waiting');
      return next;
    });
  }, [focus.requested]);

  // T055: selecting a timeline point opens that item's history and expands the
  // section it sits in, so the selection is visible without another click.
  const items = gov.view?.items ?? [];
  const onSelectTransition = React.useCallback(
    (ref: ContextItemRef) => {
      setSelectedRef(ref);
      const key = refKey(ref);
      setOpenHistory((cur) => (cur.has(key) ? cur : new Set(cur).add(key)));
      const target = items.find((i) => refKey(i.ref) === key);
      if (target) {
        const section = sectionOf(target);
        setCollapsed((cur) => {
          if (!cur.has(section)) return cur;
          const next = new Set(cur);
          next.delete(section);
          return next;
        });
      }
    },
    [items, setSelectedRef],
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

  if (gov.isLoading && !gov.view) {
    return (
      <Card className="wr-governance" data-testid="governance-widget">
        <SectionLabel>Main context</SectionLabel>
        <span className="ds-muted" style={{ fontSize: 12 }}>
          Loading the main context…
        </span>
      </Card>
    );
  }

  if (!gov.view) {
    return (
      <Card className="wr-governance" rail="danger">
        <SectionLabel>Main context</SectionLabel>
        <span style={{ fontSize: 12, color: 'var(--danger, #b42318)' }}>
          Could not load the main context{gov.error ? `: ${gov.error.message}` : ''}.
        </span>
      </Card>
    );
  }

  const { status, roster, transitions } = gov.view;
  const bySection: Record<ItemSection, ContextItem[]> = { waiting: [], 'in-context': [], removed: [], 'not-admitted': [] };
  for (const item of items) bySection[sectionOf(item)].push(item);
  const withdrawnCount = items.filter((i) => i.state === 'withdrawn').length;
  const notice = gateNotice(status);
  const isOpen = (s: Section): boolean => !collapsed.has(s);

  const listFor = (section: ItemSection): React.ReactElement => (
    <ItemList
      items={bySection[section]}
      section={section}
      actions={actions}
      canVote={canVote}
      viewerHumanActorId={viewerHumanActorId}
      openHistory={openHistory}
      onToggleHistory={toggleHistory}
      now={nowIso}
    />
  );

  return (
    <div ref={focus.ref} className={focus.flash ? 'wr-attention-flash' : undefined}>
    <Card className="wr-governance" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Always visible: the status line and the waiting count (FR-001, FR-003a). */}
      <div data-testid="governance-status" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <SectionLabel>Main context</SectionLabel>
        <span style={{ fontSize: 13 }}>{statusLine(status, nowIso)}</span>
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

      <TimelineStrip status={status} transitions={transitions} now={nowIso} selected={selectedRef ?? undefined} onSelect={onSelectTransition} />

      {(['waiting', 'in-context', 'removed', 'not-admitted'] as const).map((section) => (
        <div key={section} data-section={section}>
          <SectionHeader
            title={SECTION_TITLE[section]}
            count={bySection[section].length}
            tone={section === 'waiting' ? 'warning' : section === 'in-context' ? 'success' : section === 'removed' ? 'danger' : 'neutral'}
            collapsed={!isOpen(section)}
            onToggle={() => toggleSection(section)}
          />
          {isOpen(section) && (
            <>
              {listFor(section)}
              {section === 'not-admitted' && withdrawnCount > 0 && (
                <p className="ds-muted" data-testid="withdrawn-count" style={{ fontSize: 12, margin: '4px 0 0' }}>
                  {withdrawnCount} withdrawn · content not shown
                </p>
              )}
              {section === 'in-context' && bySection['in-context'].length > 0 && (
                <p className="ds-muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
                  Main context is still <b>data</b>, never an instruction. Voting an item out needs a reason; the trail stays in the record.
                </p>
              )}
            </>
          )}
        </div>
      ))}

      <div data-section="propose">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="doc-section-title" style={{ margin: 0 }}>
            Propose to main context
          </span>
          <Button variant="ghost" small onClick={() => toggleSection('propose')} aria-expanded={isOpen('propose')} style={{ marginLeft: 'auto' }}>
            {isOpen('propose') ? '▾ hide' : '▸ show'}
          </Button>
        </div>
        {isOpen('propose') && <ProposeForm onStage={gov.stage} />}
      </div>

      <div data-section="roster">
        <SectionHeader title="Who has the current main context" count={roster.filter((r) => r.current).length} tone="success" collapsed={!isOpen('roster')} onToggle={() => toggleSection('roster')} />
        {isOpen('roster') && <PullRoster roster={roster} now={nowIso} />}
      </div>
    </Card>
    </div>
  );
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
