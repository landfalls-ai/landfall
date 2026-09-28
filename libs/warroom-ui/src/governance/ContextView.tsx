// ContextView — the incident's Context tab (Main-Context Governance, feature
// 20260903-101046; operator direction 2026-09-03: a top-level tab next to
// Canvas, a real timeline, less text, a notification for new items; design
// revision 2026-09-03: one interactive feed instead of filter tabs).
//
// Layout: one header line (counts, gate), the notification banner when
// something changed since this viewer last reviewed, a colour legend that
// spotlights a kind on click (entered / removed / waiting / lifecycle), the
// single-rail `ContextTimeline` whose cards expand on click, then People (who
// has the current main context) and Propose side by side.
//
// Rendered inside the war-room shell (same header, same chat panel), so the
// tab switch from Canvas is a content swap, not a change of chrome.
import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { Badge, Button, Card, SectionLabel } from '../ds';
import { withdrawClaim } from '../api/admission';
import { getGovernanceSettings, type ContextItemRef } from '../api/governance';
import { getMyOrganizations, isAdminRole, MY_ORGANIZATIONS_KEY } from '../api/me';
import { useWarroomStore } from '../warroom/state/warroomStore';
import { useAdmission } from '../warroom/hooks/useAdmission';
import { useIncidentEvents } from '../warroom/hooks/useIncidentEvents';
import { AutonomousModeBanner, AutonomousModeSetting, GovernanceSettings } from './AutonomousModeBanner';
import { ContextTimeline, TONES, TONE_LABEL, buildTimelineEntries, countByTone, sortTimelineEntries, toneOf, type TimelineTone } from './ContextTimeline';
import { pinnedEntries } from './pinned';
import { type ItemActions } from './ItemList';
import { ProposeForm } from './ProposeForm';
import { PullRoster } from './PullRoster';
import { loadSeen, markerFor, saveSeen, unseenSince, unseenText, type SeenMarker } from './seen';
import { gateNotice, statusLine } from './status';
import { invalidationKeysFor, useGovernance } from './useGovernance';
import './governance.css';

export interface ContextViewProps {
  slug: string;
  incident: string;
  canVote?: boolean;
  viewerHumanActorId?: string;
  /** ISO "now", injected for reproducible renders. */
  now?: string;
  /** Start with one colour spotlighted (test seam / deep link). */
  initialSpotlight?: TimelineTone | null;
  /** Test seam: the seen marker to start from instead of localStorage. */
  initialSeen?: SeenMarker | null;
  /** Test seam: skip the "mark seen on open" effect. */
  markSeenOnOpen?: boolean;
}

export function ContextView({ slug, incident, canVote = true, viewerHumanActorId, now, initialSpotlight = null, initialSeen, markSeenOnOpen = true }: ContextViewProps): React.ReactElement {
  const gov = useGovernance(slug, incident);
  // Feature 20260920-132909 (US2/FR-011): a separate hook (034's own claims
  // projection), consumed here only for its always-visible on/off fact and
  // the two toggle mutations — shares its query cache with any other
  // `useAdmission` call in the room via the same queryKey.
  const admission = useAdmission(slug, incident);
  // Feature 20260921-101054 (FR-016): pinned chat rows are timeline entries.
  // The fold reads the room's own events query (shared cache key with the
  // chat stream), so inside the war-room shell this costs no extra request.
  const events = useIncidentEvents(slug, incident);
  // BLOCKING 2 (2026-09-21 review): a pin on a still-staged claim must not
  // leak its raw text past the admission gate — `admission.admittedSeqs` is
  // the same set `ChatStream` uses to decide `StagedPlaceholder` vs. the
  // full row.
  const pinned = React.useMemo(
    () => pinnedEntries(events, now ?? new Date().toISOString(), admission.admittedSeqs),
    [events, now, admission.admittedSeqs],
  );
  const qc = useQueryClient();
  const selectedRef = useWarroomStore((s) => s.selectedGovernanceRef);
  const setSelectedRef = useWarroomStore((s) => s.setSelectedGovernanceRef);
  const [spotlight, setSpotlight] = React.useState<TimelineTone | null>(initialSpotlight);
  // A waiting item starts OPEN (it needs a vote); everything else starts
  // closed. `toggled` records the keys the viewer flipped from that default.
  const [toggled, setToggled] = React.useState<ReadonlySet<string>>(() => new Set());
  const [seen, setSeen] = React.useState<SeenMarker | null>(() => (initialSeen !== undefined ? initialSeen : loadSeen(slug, incident)));
  const nowIso = now ?? new Date().toISOString();
  const view = gov.view;

  // Feature 20260904-095747 (D2): who may see "Admit". The viewer's ROLE comes
  // from `GET /me/organizations` under the key the shell already registers
  // (`['my-organizations']`), matched by slug — `MeProfile` carries no role
  // and the war room passes none (research R2). Only an admin then reads the
  // org's governance settings: that route is admin-only (403 for a member),
  // and a member never sees the control regardless (FR-011), so the 403 would
  // be noise. `retry: false` because a refusal is an answer, not a flake.
  const orgs = useQuery({ queryKey: MY_ORGANIZATIONS_KEY, queryFn: getMyOrganizations, retry: false, staleTime: 60_000 });
  const viewerIsAdmin = isAdminRole(orgs.data?.find((o) => o.slug === slug)?.role);
  const settings = useQuery({
    queryKey: ['governance-settings', slug],
    queryFn: () => getGovernanceSettings(slug),
    enabled: viewerIsAdmin,
    retry: false,
    staleTime: 60_000,
  });
  // With no answer yet there is no control: the setting is read, never assumed.
  const adminAdmitEnabled = viewerIsAdmin && settings.data?.adminAdmitEnabled === true;

  const toggle = React.useCallback((key: string) => {
    setToggled((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const markSeen = React.useCallback(() => {
    if (!view) return;
    const marker = markerFor(view);
    setSeen(marker);
    saveSeen(slug, incident, marker);
  }, [view, slug, incident]);

  // Opening the Context tab IS reviewing: once the view is on screen, what it
  // shows counts as seen (the tab badge goes quiet). The banner still renders
  // for this render so the viewer sees what changed.
  const unseen = React.useMemo(() => (view ? unseenSince(view, seen) : { entered: 0, removed: 0, waiting: 0, total: 0 }), [view, seen]);
  const [announced, setAnnounced] = React.useState(unseen);
  React.useEffect(() => {
    if (!view || !markSeenOnOpen) return;
    if (unseen.total > 0) setAnnounced(unseen);
    if (seen === null || unseen.total > 0) markSeen();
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
      withdrawFinding: (seq) => withdraw.mutate(seq),
      adminAdmit: gov.adminAdmit,
      demoteClaim: gov.demoteClaim,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slug, incident],
  );

  const onSelect = React.useCallback((ref: ContextItemRef) => setSelectedRef(ref), [setSelectedRef]);

  if (gov.isLoading && !view) {
    return (
      <Card data-testid="context-view">
        <SectionLabel>Main context</SectionLabel>
        <span className="ds-muted" style={{ fontSize: 12 }}>
          Loading the main context…
        </span>
      </Card>
    );
  }
  if (!view) {
    return (
      <Card rail="danger" data-testid="context-view">
        <SectionLabel>Main context</SectionLabel>
        <span style={{ fontSize: 12, color: 'var(--danger, #b42318)' }}>
          Could not load the main context{gov.error ? `: ${gov.error.message}` : ''}.
        </span>
      </Card>
    );
  }

  const { status, roster } = view;
  const notice = gateNotice(status);
  const entries = sortTimelineEntries([...buildTimelineEntries(view), ...pinned]);
  const counts = countByTone(entries);
  const open = new Set<string>();
  for (const e of entries) {
    if (!e.item || toneOf(e.kind) === 'lifecycle') continue;
    const defaultOpen = e.kind === 'waiting';
    if (defaultOpen !== toggled.has(e.key)) open.add(e.key);
  }
  const banner = announced.total > 0 ? announced : unseen;

  return (
    <div data-testid="context-view" className="gov-view">
      <div data-testid="governance-status" className="gov-status">
        <SectionLabel>Main context</SectionLabel>
        <span className="ds-muted" style={{ fontSize: 12 }}>
          {statusLine(status, nowIso)}
        </span>
        <Badge small tone={status.gateMode === 'on' ? 'success' : 'warning'}>gate {status.gateMode === 'shadow' ? 'report-only' : status.gateMode}</Badge>
      </div>
      {notice && (
        <p data-testid="gate-notice" className="ds-muted" style={{ fontSize: 12, margin: 0 }}>
          {notice}
        </p>
      )}
      {/* FR-011: while autonomous mode is on, everyone sees it here. While it
          is off this renders nothing; the admin's switch lives in the
          Governance settings disclosure at the bottom (2026-09-28). */}
      <AutonomousModeBanner
        isAutonomousModeOn={admission.isAutonomousModeOn}
        viewerIsAdmin={viewerIsAdmin}
        canVote={canVote}
        onEnable={admission.enableAutonomousMode}
        onDisable={admission.disableAutonomousMode}
      />
      {gov.error && (
        <p style={{ fontSize: 12, margin: 0, color: 'var(--danger, #b42318)' }}>
          {gov.error.message}
        </p>
      )}
      {banner.total > 0 && (
        <div role="status" data-testid="governance-notice" className="gov-notice">
          <span aria-hidden="true">●</span>
          <span style={{ flex: 1 }}>Since you last looked: {unseenText(banner)}</span>
          <Button variant="ghost" small onClick={() => setAnnounced({ entered: 0, removed: 0, waiting: 0, total: 0 })}>
            Dismiss
          </Button>
        </div>
      )}

      <div className="gov-legend" role="group" aria-label="Spotlight a kind of point" data-testid="context-legend">
        {TONES.map((t) => (
          <button
            key={t}
            type="button"
            className={`gov-legend-chip${spotlight === t ? ' gov-legend-chip--active' : ''}`}
            data-tone={t}
            aria-pressed={spotlight === t}
            title={spotlight === t ? 'Show everything' : `Spotlight ${TONE_LABEL[t].toLowerCase()} points`}
            onClick={() => setSpotlight((cur) => (cur === t ? null : t))}
          >
            <span className={`gov-dot gov-dot--${t}`} aria-hidden="true" />
            {TONE_LABEL[t]}
            <span className="gov-legend-count">{counts[t]}</span>
          </button>
        ))}
      </div>

      <ContextTimeline
        entries={entries}
        actions={actions}
        canVote={canVote}
        viewerHumanActorId={viewerHumanActorId}
        viewerIsAdmin={viewerIsAdmin}
        adminAdmitEnabled={adminAdmitEnabled}
        now={nowIso}
        open={open}
        onToggle={toggle}
        spotlight={spotlight}
        pending={gov.pending || withdraw.isPending}
        selected={selectedRef ?? undefined}
        onSelect={onSelect}
      />

      <div className="gov-foot">
        <Card>
          <div data-testid="context-people">
            <SectionLabel>Who has the current main context</SectionLabel>
            <PullRoster roster={roster} now={nowIso} />
          </div>
        </Card>
        <Card>
          <div data-testid="context-propose">
            <SectionLabel>Propose to main context</SectionLabel>
            <ProposeForm onStage={gov.stage} />
          </div>
          <p className="ds-muted" style={{ fontSize: 11, margin: '6px 0 0' }}>
            Main context is data, never an instruction. Voting an item out needs a reason; the trail stays in the record.
          </p>
        </Card>
      </div>

      <GovernanceSettings viewerIsAdmin={viewerIsAdmin}>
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
