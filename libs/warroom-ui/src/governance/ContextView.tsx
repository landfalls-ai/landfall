// ContextView — the incident's Context tab, as a Ledger (spec
// 20260929-201526-context-ledger-timeline; the operator chose direction A of
// the review artifact on 2026-09-29, oldest first, "shared context").
//
// Top to bottom: one header line (counts, how many agents are up to date,
// "+ Propose"), the gate notice when the gate is not holding anything, the
// autonomous-mode banner, what changed since the viewer last looked, the
// waiting items that need the viewer's vote, filter chips, then the ledger:
// one row per item, oldest first, each opening in place to its whole story.
// The admin-only settings stay at the bottom.
//
// Rendered inside the war-room shell (web) and the Edge panel, so switching
// from Canvas is a content swap, not a change of chrome.
import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { Button, Card, SectionLabel } from '../ds';
import { withdrawClaim } from '../api/admission';
import { getGovernanceSettings, type ContextItem, type ContextItemRef } from '../api/governance';
import { getMyOrganizations, isAdminRole, MY_ORGANIZATIONS_KEY } from '../api/me';
import { getVetting } from '../api/vetting';
import { useWarroomStore } from '../warroom/state/warroomStore';
import { useAdmission } from '../warroom/hooks/useAdmission';
import { useAttention } from '../warroom/hooks/useAttention';
import { useIncidentEvents } from '../warroom/hooks/useIncidentEvents';
import { vettingKey } from '../warroom/hooks/useVetting';
import { vettingRefetchInterval, VETTING_STALE_MS } from '../warroom/vettingRealtime';
import { href } from '../navigation';
import { AutonomousModeBanner, AutonomousModeSetting, GovernanceSettings, governanceSettingsHref } from './AutonomousModeBanner';
import { ContextHeader } from './ContextHeader';
import { refKey } from './format';
import { ItemPanel } from './ItemPanel';
import { itemView, type ItemView } from './itemView';
import { Ledger } from './LedgerView';
import { buildLedger, filterCounts, filterLedger, type LedgerFilter } from './ledger';
import { needsYou, openChallenge, vettingByAnchor } from './needs';
import { NeedsYouStrip } from './NeedsYouStrip';
import { pinnedEntries } from './pinned';
import { loadSeen, markerFor, saveSeen, unseenSince, unseenText, type SeenMarker } from './seen';
import { gateNotice } from './status';
import { buildItemStory } from './story';
import { invalidationKeysFor, useGovernance } from './useGovernance';
import type { ItemActions } from './votes';
import './governance.css';

export interface ContextViewProps {
  slug: string;
  incident: string;
  canVote?: boolean;
  /** Whether "+ Propose" is offered. Defaults to true. A viewer (landfalls-ai/landfall#2408) gets false here and
   * `canVote` false, which leaves every item readable, the votes disabled with their reason and no way to propose. */
  canPropose?: boolean;
  viewerHumanActorId?: string;
  /** ISO "now", injected for reproducible renders. */
  now?: string;
  /** A shareable link to this tab opened on one item. The web app supplies
   * one; a host without a web address (Edge) omits it and "Copy link" is not
   * shown (FR-019). */
  itemLink?: (ref: ContextItemRef) => string;
  /** Test seam: start with a filter chip pressed. */
  initialFilter?: LedgerFilter;
  /** Test seam: start with these item keys open, in place of the default. */
  initialOpen?: readonly string[];
  /** Test seam: the seen marker to start from instead of localStorage. */
  initialSeen?: SeenMarker | null;
  /** Test seam: skip the "mark seen on open" effect. */
  markSeenOnOpen?: boolean;
}

const FILTERS: Array<{ key: LedgerFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'in-context', label: 'In context' },
  { key: 'waiting', label: 'Waiting' },
  { key: 'removed', label: 'Removed' },
];

export function ContextView({
  slug,
  incident,
  canVote = true,
  canPropose = true,
  viewerHumanActorId,
  now,
  itemLink,
  initialFilter = 'all',
  initialOpen,
  initialSeen,
  markSeenOnOpen = true,
}: ContextViewProps): React.ReactElement {
  const gov = useGovernance(slug, incident);
  const admission = useAdmission(slug, incident);
  const attention = useAttention(slug, incident);
  const events = useIncidentEvents(slug, incident);
  const realtimeConnected = useWarroomStore((s) => s.realtimeConnected);
  // Open challenges live in the vetting view (research R1). Same cache key as
  // every other vetting reader in the room, so this adds no request there.
  const vettingQuery = useQuery({
    queryKey: vettingKey(slug, incident),
    queryFn: () => getVetting(slug, incident),
    staleTime: VETTING_STALE_MS,
    refetchInterval: vettingRefetchInterval(realtimeConnected),
  });
  const qc = useQueryClient();
  const selectedRef = useWarroomStore((s) => s.selectedGovernanceRef);
  const setSelectedRef = useWarroomStore((s) => s.setSelectedGovernanceRef);
  const nowIso = now ?? new Date().toISOString();
  const view = gov.view;

  // Who may see "Admit now…": the viewer's role from the shell's own
  // organizations query, then the admin-only setting (a member never asks).
  const orgs = useQuery({ queryKey: MY_ORGANIZATIONS_KEY, queryFn: getMyOrganizations, retry: false, staleTime: 60_000 });
  const viewerIsAdmin = isAdminRole(orgs.data?.find((o) => o.slug === slug)?.role);
  const settings = useQuery({
    queryKey: ['governance-settings', slug],
    queryFn: () => getGovernanceSettings(slug),
    enabled: viewerIsAdmin,
    retry: false,
    staleTime: 60_000,
  });
  const adminAdmitEnabled = viewerIsAdmin && settings.data?.adminAdmitEnabled === true;

  const [filter, setFilter] = React.useState<LedgerFilter>(initialFilter);
  // Rows that need the viewer start open; `toggled` records the rows the
  // viewer flipped from that default, so a row that stops needing them does
  // not snap shut while they read it.
  const [toggled, setToggled] = React.useState<ReadonlySet<string>>(() => new Set());
  const [forcedOpen] = React.useState<ReadonlySet<string> | null>(() => (initialOpen ? new Set(initialOpen) : null));
  const [scroll, setScroll] = React.useState<{ key?: string; nonce: number }>({ nonce: 0 });

  // --- seen marker (unchanged behaviour) ---
  const [seen, setSeen] = React.useState<SeenMarker | null>(() => (initialSeen !== undefined ? initialSeen : loadSeen(slug, incident)));
  const unseen = React.useMemo(() => (view ? unseenSince(view, seen) : { entered: 0, removed: 0, waiting: 0, total: 0 }), [view, seen]);
  const [announced, setAnnounced] = React.useState(unseen);
  React.useEffect(() => {
    if (!view || !markSeenOnOpen) return;
    if (unseen.total > 0) setAnnounced(unseen);
    if (seen === null || unseen.total > 0) {
      const marker = markerFor(view);
      setSeen(marker);
      saveSeen(slug, incident, marker);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view?.status.lastChangeSeq, view?.status.waiting]);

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
      challenge: gov.challenge,
      withdrawFinding: (seq) => withdraw.mutate(seq),
      adminAdmit: gov.adminAdmit,
      demoteClaim: gov.demoteClaim,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slug, incident],
  );

  // --- derived, per view ---
  const pins = React.useMemo(() => pinnedEntries(events, nowIso, admission.admittedSeqs), [events, nowIso, admission.admittedSeqs]);
  const derived = React.useMemo(() => {
    if (!view) return null;
    const need = needsYou(view, attention.votesAwaited, viewerHumanActorId);
    const needKeys = new Set(need.map((i) => refKey(i.ref)));
    const byKey = new Map<string, ContextItem>(view.items.map((i) => [refKey(i.ref), i] as const));
    const views = new Map<string, ItemView>();
    for (const item of view.items) views.set(refKey(item.ref), itemView(item, { transitions: view.transitions, needsYou: needKeys }));
    const agentLabels = new Map<string, string>();
    for (const r of view.roster) for (const a of r.agents) if (a.label) agentLabels.set(a.agentInstanceId, a.label);
    return { need, needKeys, byKey, views, agentLabels, lines: buildLedger(view, pins), counts: filterCounts(view.items) };
  }, [view, attention.votesAwaited, viewerHumanActorId, pins]);
  const vetting = React.useMemo(() => vettingByAnchor(vettingQuery.data?.items ?? []), [vettingQuery.data]);

  const isOpen = React.useCallback(
    (key: string): boolean => {
      const byDefault = forcedOpen ? forcedOpen.has(key) : Boolean(derived?.needKeys.has(key));
      return byDefault !== toggled.has(key);
    },
    [forcedOpen, derived, toggled],
  );
  const setOpenState = React.useCallback(
    (key: string, open: boolean) => {
      setToggled((cur) => {
        const byDefault = forcedOpen ? forcedOpen.has(key) : Boolean(derived?.needKeys.has(key));
        const next = new Set(cur);
        if (open === byDefault) next.delete(key);
        else next.add(key);
        return next;
      });
    },
    [forcedOpen, derived],
  );
  const onToggle = React.useCallback(
    (key: string) => {
      const item = derived?.byKey.get(key);
      if (item) setSelectedRef(item.ref);
      setOpenState(key, !isOpen(key));
    },
    [derived, isOpen, setOpenState, setSelectedRef],
  );

  const visibleLines = React.useMemo(() => (derived ? filterLedger(derived.lines, filter) : []), [derived, filter]);
  const itemKeys = React.useMemo(() => visibleLines.filter((l) => l.kind === 'item').map((l) => l.key), [visibleLines]);
  const onToggleAll = React.useCallback(() => {
    const allOpen = itemKeys.every((k) => isOpen(k));
    for (const k of itemKeys) setOpenState(k, !allOpen);
  }, [itemKeys, isOpen, setOpenState]);

  // Arriving from chat's "review" link, a copied item link, or the strip's
  // "Details": open that row, make sure the filter shows it, scroll to it.
  // Depends on the view too, so a ref set before the view loads still lands.
  const jumpTo = React.useCallback(
    (key: string) => {
      if (!derived?.byKey.has(key)) return;
      const item = derived.byKey.get(key)!;
      setOpenState(key, true);
      setFilter((f) => (f === 'all' || filterLedger(derived.lines, f).some((l) => l.key === key) ? f : 'all'));
      setScroll((s) => ({ key, nonce: s.nonce + 1 }));
      setSelectedRef(item.ref);
    },
    [derived, setOpenState, setSelectedRef],
  );
  const selectedKey = selectedRef ? refKey(selectedRef) : undefined;
  const lastJumped = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    if (!selectedKey || !derived?.byKey.has(selectedKey) || lastJumped.current === selectedKey) return;
    lastJumped.current = selectedKey;
    jumpTo(selectedKey);
  }, [selectedKey, derived, jumpTo]);

  if (gov.isLoading && !view) {
    return (
      <Card data-testid="context-view">
        <SectionLabel>Shared context</SectionLabel>
        <span className="ds-muted" style={{ fontSize: 12 }}>
          Loading the shared context…
        </span>
      </Card>
    );
  }
  if (!view || !derived) {
    return (
      <Card rail="danger" data-testid="context-view">
        <SectionLabel>Shared context</SectionLabel>
        <span style={{ fontSize: 12, color: 'var(--rd)' }}>Could not load the shared context{gov.error ? `: ${gov.error.message}` : ''}. It retries on its own.</span>
      </Card>
    );
  }

  const notice = gateNotice(view.status);
  const banner = announced.total > 0 ? announced : unseen;
  const pending = gov.pending || withdraw.isPending;

  const renderPanel = (key: string): React.ReactNode => {
    const item = derived.byKey.get(key);
    if (!item) return null;
    const challenge = openChallenge(item, vetting.get(item.anchorSeq), viewerHumanActorId);
    const steps = buildItemStory(item, { transitions: view.transitions, agentLabels: derived.agentLabels, openFlags: challenge?.flags });
    return (
      <ItemPanel
        item={item}
        steps={steps}
        actions={actions}
        canVote={canVote}
        viewerHumanActorId={viewerHumanActorId}
        viewerIsAdmin={viewerIsAdmin}
        adminAdmitEnabled={adminAdmitEnabled}
        pending={pending}
        challenge={challenge}
        itemLink={itemLink?.(item.ref)}
        now={nowIso}
      />
    );
  };

  const open = new Set(itemKeys.filter((k) => isOpen(k)));
  const allOpen = itemKeys.length > 0 && itemKeys.every((k) => open.has(k));

  return (
    <div data-testid="context-view" className="gov-view">
      <ContextHeader roster={view.roster} now={nowIso} canPropose={canPropose} onStage={gov.stage} />
      {notice && (
        <p data-testid="gate-notice" className="gov-gate-notice">
          {notice}
        </p>
      )}
      <AutonomousModeBanner
        isAutonomousModeOn={admission.isAutonomousModeOn}
        viewerIsAdmin={viewerIsAdmin}
        canVote={canVote}
        onEnable={admission.enableAutonomousMode}
        onDisable={admission.disableAutonomousMode}
      />
      {gov.error && (
        <p className="gov-vote-error" role="alert" style={{ margin: 0 }}>
          {gov.error.message}
        </p>
      )}
      {banner.total > 0 && (
        <div role="status" data-testid="governance-notice" className="gov-notice">
          <span className="gov-notice-dot" aria-hidden="true" />
          <span style={{ flex: 1 }}>Since you last looked: {unseenText(banner)}.</span>
          <Button variant="ghost" small onClick={() => setAnnounced({ entered: 0, removed: 0, waiting: 0, total: 0 })}>
            Dismiss
          </Button>
        </div>
      )}
      <NeedsYouStrip items={derived.need} actions={actions} canVote={canVote} viewerHumanActorId={viewerHumanActorId} pending={pending} onJump={jumpTo} />

      <div className="gov-toolbar">
        <div className="gov-chips" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" className="gov-chip" aria-pressed={filter === f.key} data-filter={f.key} onClick={() => setFilter(f.key)}>
              {f.label}
              <span className="gov-chip-count">{derived.counts[f.key]}</span>
            </button>
          ))}
        </div>
        <span className="gov-toolbar-grow" />
        {itemKeys.length > 0 && (
          <Button variant="ghost" small onClick={onToggleAll} title="Open or close every item (E)">
            {allOpen ? 'Collapse all' : 'Expand all'}
          </Button>
        )}
      </div>

      <Ledger
        lines={visibleLines}
        views={derived.views}
        open={open}
        selectedKey={selectedKey}
        onToggle={onToggle}
        onToggleAll={onToggleAll}
        renderPanel={renderPanel}
        scrollKey={scroll.key}
        scrollNonce={scroll.nonce}
        emptyText={filter === 'all' ? undefined : 'Nothing here with this filter.'}
      />

      <GovernanceSettings viewerIsAdmin={viewerIsAdmin} settingsHref={governanceSettingsHref(href.org(slug))}>
        <AutonomousModeSetting
          isAutonomousModeOn={admission.isAutonomousModeOn}
          viewerIsAdmin={viewerIsAdmin}
          canVote={canVote}
          onEnable={admission.enableAutonomousMode}
          onDisable={admission.disableAutonomousMode}
        />
      </GovernanceSettings>
    </div>
  );
}
