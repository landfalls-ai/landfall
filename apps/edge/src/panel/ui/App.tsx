// App.tsx — the panel surface (Landfall Edge T053).
//
// "Timeline, presence, line claims, open decisions, and a visible stale badge
// carrying the mirror's age. Thin shell only — the war-room React surface is
// reused, not reimplemented."
//
// ⚠️ WHAT "REUSED" MEANS HERE, STATED RATHER THAN LEFT TO LOOK LIKE A SHORTFALL.
// The panel reuses `@landfall/warroom-ui`'s DESIGN SYSTEM and its presentation
// helpers, and it deliberately does NOT mount its data hooks
// (`useIncidentEvents`, `usePresence`, `useLiveRoom`, …). Those hooks FETCH, and
// two binding rules say the panel must not:
//
//   • Appendix A6 — every read is served from the LOCAL MIRROR, never the
//     network. A control-plane partition degrades a read to stale-marked-with-
//     its-age, never a hang and never an empty view (US1 AS4, FR-004). A hook
//     that fetched would spin during a partition, which is precisely the
//     behaviour the requirement rules out.
//   • `contracts/panel-daemon-ipc.md` — no verb returns a token or a
//     credential; the panel authenticates to the daemon by filesystem
//     permission. It HAS no bearer token, so `warRoomHost().getAccessToken()`
//     would return null and every one of those hooks would 401.
//
// The daemon is the one process with a control-plane connection, and it writes
// what it learns into the mirror these reads come from. That is the whole shape
// of the local-first design, and the renderer's own CSP (`index.html`,
// `connect-src 'none'`) makes it a property of the document rather than a
// convention this file follows.
//
// So the reuse is real and it is at the layer where reuse is correct: one design
// system, one set of tones and chips and dots, one `describeAge`, one
// attribution rule — rather than one Socket.IO client and one resync protocol
// written twice, which is what T015 extracted `libs/warroom-ui` to prevent.
import { useCallback, useEffect, useState, type JSX } from 'react';

import { Card, Chip, SectionLabel, StatusDot, statusTone } from '@landfall/warroom-ui';
import { projectLineClaims, type LineClaimEntry } from '@landfall/edge-consolidation';
import { projectProposals, requiredForMajority } from '@landfall/vetting';

import type { Aged } from '../../daemon/ipc/protocol';
import type { TimelineRow } from '../../daemon/ipc/read-verbs';
import type { TierId } from '../../daemon/harness/discover';
import {
  BRIEF_SECTION_LABELS,
  BRIEF_SECTION_ORDER,
  BRIEF_SECTION_TONES,
} from './brief-order';
import { ConnectionState, StaleBadge } from './ConnectionState';
import { DecisionsPanel } from './DecisionsPanel';
import { buildDecisionsView } from './decisions-view';
import { FirstRun } from './FirstRun';
import { GuardrailIndicator } from './GuardrailIndicator';
import { JoinFlow } from './JoinFlow';
import { AttachModePicker } from './AttachModePicker';
import {
  assertAttachAccepted,
  buildAttachHostViews,
  buildAttachModeViews,
  type AttachHostView,
  type AttachModeView,
} from './attach-modes';
import {
  attachHarness,
  attachHost,
  castVote,
  detachHost,
  orgOpenIncident,
  orgSignIn,
  orgSignOut,
  readFrame,
  readHarnesses,
  readHarnessIcons,
  readHosts,
  readOrgDashboard,
  readOrgSession,
  readStatus,
  readTimeline,
  type BriefItem,
  type DashboardSnapshot,
  type OrgSessionSummary,
  type PanelDaemonState,
  type PanelFrame,
} from './daemon';
import { Dashboard } from './Dashboard';
import { Settings } from './Settings';
import { OrgSwitcher } from './OrgSwitcher';
import { Welcome } from './Welcome';
import { NavRail, type NavPage } from './NavRail';

const EMPTY_DASHBOARD: DashboardSnapshot = {
  incidents: { value: [], stale: false },
  postmortems: { value: [], stale: false },
  members: { value: [], stale: false },
};

/**
 * How often the panel re-reads the daemon.
 *
 * This is a LOCAL poll over a Unix socket, not a network one — it costs a
 * connect and a few hundred bytes, and it never reaches the control plane. The
 * daemon is what follows the push stream; the panel following a second push
 * stream of its own would be the duplicate realtime client this whole design
 * exists to avoid.
 */
const POLL_MS = 1_000;

/**
 * Per-machine, per-viewer only — never a fact this or any other investigator's
 * VIEW of the incident depends on, which is the line the rest of this file's
 * header draws around what may live outside the daemon's mirror. Losing it
 * (a cleared profile, a private window) just means the wizard shows once
 * more; nothing about attach state itself is stored here — that stays exactly
 * where `FirstRun.tsx`'s header says it does, in the daemon.
 */
const FIRST_RUN_STORAGE_KEY = 'landfall-edge:first-run-complete';

function readFirstRunDone(): boolean {
  try {
    return localStorage.getItem(FIRST_RUN_STORAGE_KEY) === '1';
  } catch {
    // Storage blocked or unavailable: fail open to the wizard rather than
    // throw. Seeing it again is a minor annoyance; a blank panel is not.
    return false;
  }
}

function writeFirstRunDone(): void {
  try {
    localStorage.setItem(FIRST_RUN_STORAGE_KEY, '1');
  } catch {
    // Same fallback direction as the read above: if it can't be remembered,
    // the wizard just reappears next launch rather than the write throwing
    // past the click handler that made it.
  }
}

export interface AppProps {
  /** Redeem a join link. Supplied by the host so a test can render this surface
   * without a daemon behind it. */
  onJoin(code: string): Promise<void>;
}

export function App({ onJoin }: AppProps): JSX.Element {
  const [state, setState] = useState<PanelDaemonState>({ kind: 'no-bridge' });
  const [frame, setFrame] = useState<Aged<PanelFrame | null> | undefined>();
  const [timeline, setTimeline] = useState<Aged<TimelineRow[]> | undefined>();
  const [attachViews, setAttachViews] = useState<AttachModeView[]>([]);
  const [hostViews, setHostViews] = useState<AttachHostView[]>([]);
  const [harnessIcons, setHarnessIcons] = useState<Record<string, string>>({});
  const [discoveryReady, setDiscoveryReady] = useState(false);
  const [firstRunDone, setFirstRunDone] = useState<boolean>(readFirstRunDone);
  const [orgSession, setOrgSession] = useState<OrgSessionSummary>({ signedIn: false });
  const [dashboard, setDashboard] = useState<DashboardSnapshot>(EMPTY_DASHBOARD);
  // specs/20260911-153730-org-signin-dashboard, T045-T047 (User Story 3),
  // extended 2026-09-13 into a real page-nav state (`page`) rather than a
  // single settings boolean, so Home/Attach/Settings are distinct
  // destinations behind `NavRail` instead of one long scroll. Both remain
  // per-machine, per-viewer only — never a fact the daemon's mirror depends
  // on, same reasoning `firstRunDone` above already documents.
  const [page, setPage] = useState<NavPage>('home');
  const [showOrgSwitcher, setShowOrgSwitcher] = useState(false);

  const refresh = useCallback(async (): Promise<void> => {
    const [nextState, nextFrame, nextTimeline, harnesses, hosts, icons, nextOrgSession, nextDashboard] =
      await Promise.all([
        readStatus(),
        readFrame(),
        // The last 200 entries. A war room this narrow shows a tail, and the
        // daemon holds the whole incident for anything that needs more.
        readTimeline(-1, 200),
        readHarnesses(),
        readHosts(),
        // Cheap on repeat: the daemon memoizes this (`harnessIcons`'s own doc
        // comment) — every poll after the first just returns the same object.
        readHarnessIcons(),
        // specs/20260911-153730-org-signin-dashboard: room-independent, polled
        // on the same local-socket cadence as everything else here — never a
        // second network client (research.md R4).
        readOrgSession(),
        readOrgDashboard(),
      ]);
    setState(nextState);
    setFrame(nextFrame);
    setTimeline(nextTimeline);
    setAttachViews(buildAttachModeViews(harnesses));
    setHostViews(buildAttachHostViews(hosts));
    setHarnessIcons(icons);
    setOrgSession(nextOrgSession.value);
    setDashboard(nextDashboard);
    // Set once and never back to false — "looked, found nothing" and "never
    // looked" are different sentences on a blank screen (`FirstRun.tsx`'s own
    // `ready` prop), and a later poll finding zero harnesses must not revert a
    // screen that already told the truth once.
    setDiscoveryReady(true);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const joined = frame?.value != null;
  const claims = timeline ? projectLineClaims(timeline.value.map(toEdgeEvent)) : [];

  // ⚠️ THE DECISIONS VIEW IS FOLDED FROM THE MIRROR, USING THE SAME `libs/vetting`
  // FOLD AND THE SAME MAJORITY RULE THE SERVER USES (T111). A panel that counted
  // votes its own way would show a majority the server does not agree exists,
  // during the one moment somebody is deciding whether to act.
  //
  // The DENOMINATOR is the frame's participant list restricted to humans — what
  // the daemon last learned from the control plane. It is a MIRROR of FR-030's
  // denominator, not a second computation of presence: when it is stale the
  // header's stale badge already says so, and the server's own verdict is the
  // one that lands on the timeline.
  const decisions = timeline
    ? buildDecisionsView({
        proposals: projectProposals(timeline.value.map(toEdgeEvent)),
        joinedHumanCount: (frame?.value?.participants ?? []).filter(
          (p) => p.kind !== 'agent' && p.active !== false,
        ).length,
        requiredForMajority,
      })
    : [];

  const onVote = useCallback(
    async (proposalId: string, position: 'support' | 'oppose'): Promise<void> => {
      // A CLIENT-GENERATED key, minted per click. A retry of the same click
      // carries the same key and lands once; a genuinely changed mind is a new
      // click with a new key and replaces the earlier vote (FR-028).
      await castVote(proposalId, position, `panel-${proposalId}-${position}-${Date.now()}`);
      // Refresh from the mirror rather than flipping the row locally: the
      // verdict has exactly one path by which it becomes true.
      await refresh();
    },
    [refresh],
  );

  const attached = state.kind === 'connected'
    ? Object.fromEntries(state.status.attach.map((a) => [a.harnessId, a.tier]))
    : undefined;

  const onAttachHarness = useCallback(
    async (harnessId: string, tier: TierId): Promise<void> => {
      const ack = await attachHarness(harnessId, tier, `panel-attach-${harnessId}-${tier}-${Date.now()}`);
      // Throws on a rejection or a missing answer — see `assertAttachAccepted`'s
      // own doc comment for why this line is the fix for a real, reported bug.
      assertAttachAccepted(ack);
      await refresh();
    },
    [refresh],
  );

  const onOrgSignIn = useCallback(async (): Promise<void> => {
    const ack = await orgSignIn(`panel-org-signin-${Date.now()}`);
    if (!ack || ack.outcome === 'rejected-locally') {
      throw new Error(ack?.reason ?? 'The Landfall Edge daemon did not answer.');
    }
    // The browser handoff runs in the background (research.md R1) — refresh
    // now to pick up "opening your browser" state, and again shortly after so
    // a fast sign-in shows up without waiting for the next 1s poll tick.
    await refresh();
  }, [refresh]);

  const onOrgSignOut = useCallback(async (): Promise<void> => {
    const ack = await orgSignOut(`panel-org-signout-${Date.now()}`);
    if (!ack || ack.outcome === 'rejected-locally') {
      throw new Error(ack?.reason ?? 'The Landfall Edge daemon did not answer.');
    }
    await refresh();
  }, [refresh]);

  const onOpenIncident = useCallback(
    async (incidentId: string): Promise<void> => {
      const ack = await orgOpenIncident(incidentId, `panel-open-incident-${incidentId}-${Date.now()}`);
      if (!ack || ack.outcome === 'rejected-locally') {
        throw new Error(ack?.reason ?? 'That incident could not be opened.');
      }
      // Re-reads `frame` — once populated, `joined` flips true and the war
      // room view (below) takes over, the same transition a `/j/<code>`
      // join already produces.
      await refresh();
    },
    [refresh],
  );

  if (!firstRunDone) {
    // ⚠️ THE WHOLE SCREEN, NOT AN OVERLAY. `FirstRun.tsx`'s own header says why
    // this is safe to gate on rather than incident state: it reads and writes
    // nothing the daemon's mirror depends on, only a per-machine "have I shown
    // this" flag. Nothing else in `.edge-panel` mounts underneath it — a
    // first-time investigator sees exactly one screen, one decision at a time,
    // the same SC-015 principle `sc015-first-run.spec.ts` already holds the
    // rest of the walk to.
    return (
      <div className="edge-panel">
        <FirstRun
          views={attachViews}
          ready={discoveryReady}
          attached={attached}
          icons={harnessIcons}
          onAttach={onAttachHarness}
          onDone={() => {
            writeFirstRunDone();
            setFirstRunDone(true);
          }}
        />
      </div>
    );
  }

  // ── View selection (revised 2026-09-13, operator directive: a Slack-like
  // multi-page flow instead of one long scroll) ───────────────────────────
  //
  // Three destinations past FirstRun, and the ORDER below is the rule:
  //   'welcome'    — nobody is signed in and no incident is open. One clear
  //                  action (sign in), plus the join-by-link path FR-008
  //                  still guarantees works with no account at all.
  //   'org-picker' — signed in, more than one org, none chosen, and NOT
  //                  already mid-incident. `orgSignIn()`'s own v1 policy
  //                  (main.ts) never auto-picks among several orgs, so this
  //                  is the one state a plain sign-in can leave someone in.
  //   'shell'      — everything else: a chosen org, OR no org needed because
  //                  a direct `/j/<code>` link already did the joining
  //                  (quickstart.md's own "signed in AND mid-incident via a
  //                  direct link simultaneously" edge case takes this path
  //                  precisely because `!joined` is false).
  const view: 'welcome' | 'org-picker' | 'shell' =
    !orgSession.signedIn && !joined
      ? 'welcome'
      : orgSession.signedIn && !orgSession.orgSlug && !joined
        ? 'org-picker'
        : 'shell';

  const warRoomContent = joined ? (
    <>
      <IncidentHeader frame={frame!.value} aged={frame!} />
      <OpenDecisions frame={frame!.value} />
      {/* US4: proposals with their human votes and — kept structurally
          apart — the agents' evidence. Placed above the line claims because
          an open proposal is the thing in this panel that is waiting on a
          person. */}
      <DecisionsPanel rows={decisions} onVote={onVote} />
      <LineClaims claims={claims} />
      <Presence frame={frame!.value} />
      <Timeline rows={timeline?.value ?? []} />
    </>
  ) : null;

  return (
    <div className="edge-panel">
      {/* ⚠️ T171 — RENDERED BEFORE THE JOIN GATE, AND IN EVERY STATE INCLUDING
          "not joined", "not signed in", and mid-onboarding — REVISED
          2026-09-13 into a compact status row rather than a pinned-open
          paragraph. Guardrails are TENANT configuration, not incident state
          (`data-model.md` §11), and the one thing this surface must never do
          is let its absence be read as reassurance: a local PDP is only as
          strong as the process running it, and FR-040/SC-012 REQUIRE that an
          investigator can quit Edge and keep working. The binding
          requirement is "never hidden, never inferred" — satisfied by
          `GuardrailIndicator`'s dot being unconditional and identical on
          every page, not by the full explanation being force-printed on all
          of them; that text is one click away (`GuardrailIndicator.tsx`'s
          own header has the full reasoning), same as every macOS menu-bar
          status item works. Stays above the `view`/`page` branching below,
          not inside any one destination, for the same reason it always did:
          nothing about guardrail visibility should depend on which page is
          selected. */}
      {/* ⚠️ THE WHOLE `guardrail` OBJECT IS PASSED, `enforcement` INCLUDED. It
          used to pass `state` alone, so `buildGuardrailView` fell back to its
          (then optimistic) default and rendered "Guardrails active … refused
          before they run" for a session with no pre-execution hook registered,
          which refused nothing. The daemon measures enforcement from the
          harness's own settings file; the panel renders it rather than assuming
          it. */}
      <div className="edge-status-bar">
        <ConnectionState state={state} />
        <GuardrailIndicator
          guardrail={
            state.kind === 'connected'
              ? state.status.guardrail
              : { state: 'inactive', enforcement: 'advisory' }
          }
          daemonAbsent={state.kind !== 'connected'}
        />
      </div>

      {view === 'welcome' ? (
        <div className="edge-panel__prose">
          <Welcome onSignIn={onOrgSignIn} onJoin={onJoin} />
        </div>
      ) : view === 'org-picker' ? (
        <div className="edge-panel__prose">
          <OrgSwitcher session={orgSession} onSwitched={refresh} />
        </div>
      ) : (
        <div className="edge-shell">
          <NavRail
            page={page}
            onNavigate={setPage}
            session={orgSession}
            onOpenOrgSwitcher={() => setShowOrgSwitcher(true)}
            inWarRoom={joined}
            onSignIn={orgSession.signedIn ? undefined : onOrgSignIn}
          />
          <div className="edge-shell__content">
            {joined ? (
              warRoomContent
            ) : page === 'attach' ? (
              /* FR-033 / FR-043: how Landfall attaches, per harness, plus the
                 hosts that can spawn it (feature 20260905-104436, T039).
                 Attaching is a machine-level choice, not an incident-level
                 one — reachable here regardless of sign-in state. */
              state.kind === 'connected' ? (
                <AttachModePicker
                  views={attachViews}
                  hosts={hostViews}
                  attached={attached}
                  onAttach={onAttachHarness}
                  onAttachHost={async (hostId, channelId) => {
                    await attachHost(hostId, channelId, `panel-attach-host-${hostId}-${Date.now()}`);
                    await refresh();
                  }}
                  onDetachHost={async (hostId) => {
                    await detachHost(hostId, `panel-detach-host-${hostId}-${Date.now()}`);
                    await refresh();
                  }}
                />
              ) : (
                <p className="edge-empty">Landfall Edge is not running, so nothing can attach right now.</p>
              )
            ) : page === 'settings' ? (
              <Settings
                session={orgSession}
                onSignIn={onOrgSignIn}
                onSignOut={onOrgSignOut}
                onOpenOrgSwitcher={() => setShowOrgSwitcher(true)}
              />
            ) : (
              <>
                {/* specs/20260911-153730-org-signin-dashboard, T040/T041: the
                    org-wide home surface — shown once an org is active. A
                    signed-out or not-yet-chosen-org viewer never reaches
                    'shell' without `joined` being true (see `view` above), so
                    this branch is reached only with a real org active. */}
                {orgSession.signedIn && orgSession.orgSlug ? (
                  <Dashboard dashboard={dashboard} onOpenIncident={onOpenIncident} />
                ) : null}
                <JoinFlow onJoin={onJoin} />
              </>
            )}
          </div>
          {showOrgSwitcher ? (
            <div className="edge-org-switcher-overlay">
              <OrgSwitcher session={orgSession} onClose={() => setShowOrgSwitcher(false)} onSwitched={refresh} />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Adapt a mirror row to the shape `@landfall/edge-consolidation`'s folds read.
 * `createdAt` is carried as `occurredAt` for display only — the fold orders by
 * `seq` and nothing here changes that (T057). */
function toEdgeEvent(row: TimelineRow): {
  seq: number;
  type: string;
  occurredAt: string;
  payload: Record<string, unknown>;
} {
  return { seq: row.seq, type: row.type, occurredAt: row.createdAt, payload: row.payload };
}

function IncidentHeader({
  frame,
  aged,
}: {
  frame: PanelFrame | null;
  aged: Aged<PanelFrame | null>;
}): JSX.Element {
  const incident = frame?.incident;
  return (
    <header className="edge-panel__header">
      <StatusDot tone={statusTone(incident?.status)} pulse={!aged.stale} />
      <h1>{incident?.title ?? 'Incident'}</h1>
      {incident?.severity ? <Chip tone="danger">{incident.severity}</Chip> : null}
      {/* T053's "visible stale badge carrying the mirror's age". */}
      <StaleBadge stale={aged.stale} freshnessMs={aged.freshnessMs} />
    </header>
  );
}

/**
 * ⚠️ ESTABLISHED AND RULED-OUT FIRST, WORKING THEORIES LAST — FR-007 and US1
 * AS5, and the ORDER IS THE REQUIREMENT, not a layout preference.
 *
 * The order itself lives in `brief-order.ts` as a named, tested constant rather
 * than in the sequence of four elements below, because an ordering expressed
 * only as JSX is one any refactor can reverse silently. Nothing here sorts and
 * nothing iterates `Object.keys(brief)` — `ContextFrame`'s own field order puts
 * `workingTheory` ahead of `disproved`, which would satisfy no requirement at
 * all.
 */
function OpenDecisions({ frame }: { frame: PanelFrame | null }): JSX.Element | null {
  const brief = frame?.brief;
  if (!brief) return null;
  return (
    <>
      {BRIEF_SECTION_ORDER.map((key) => (
        <BriefSection
          key={key}
          label={BRIEF_SECTION_LABELS[key]}
          items={brief[key]}
          tone={BRIEF_SECTION_TONES[key]}
        />
      ))}
    </>
  );
}

function BriefSection({
  label,
  items,
  tone,
}: {
  label: string;
  items: BriefItem[] | undefined;
  tone: 'success' | 'neutral' | 'accent' | 'warning';
}): JSX.Element | null {
  if (!items || items.length === 0) return null;
  return (
    <section>
      <SectionLabel>{label}</SectionLabel>
      {items.map((item) => (
        <Card key={item.seq ?? item.statement}>
          <p>{item.statement}</p>
          <footer>
            <Chip tone={tone}>{item.basis ?? label}</Chip>
            {/* A display NAME, never a raw id — the codebase's own rule
                (`libs/vetting/src/appendix.ts`), and the frame already carries
                the resolved name so nothing here needs to look one up. */}
            <span>{item.by ?? 'Participant'}</span>
          </footer>
        </Card>
      ))}
    </section>
  );
}

/** Who owns which line (FR-007). Only HELD claims: a released line is not
 * somebody's, and showing it as theirs is how two people end up on one line. */
function LineClaims({ claims }: { claims: LineClaimEntry[] }): JSX.Element | null {
  const held = claims.filter((c) => c.state === 'held');
  if (held.length === 0) return null;
  return (
    <section>
      <SectionLabel>Lines being worked</SectionLabel>
      {held.map((claim) => (
        <div key={claim.claimId} className="edge-line-claim">
          <Chip tone="accent">{claim.label}</Chip>
          <span>{claim.holder.displayName}</span>
        </div>
      ))}
    </section>
  );
}

function Presence({ frame }: { frame: PanelFrame | null }): JSX.Element | null {
  const participants = frame?.participants ?? [];
  if (participants.length === 0) return null;
  return (
    <section>
      <SectionLabel>In the room</SectionLabel>
      {participants.map((p) => (
        <div key={`${p.humanActorId ?? ''}:${p.displayName ?? ''}`} className="edge-presence">
          {/* `active === undefined` means PRESENCE UNKNOWN, which is NOT the
              same as known-inactive — `FrameParticipant`'s own doc says never
              to collapse the two, because the presence store being unreachable
              would otherwise render as "everybody left". */}
          <StatusDot tone={p.active === undefined ? 'neutral' : p.active ? 'success' : 'warning'} />
          <span>{p.displayName ?? 'Participant'}</span>
          {p.doing ? <span className="edge-presence__doing">{p.doing}</span> : null}
        </div>
      ))}
    </section>
  );
}

/** The tail of the timeline. Newest last, in `seq` order, exactly as the mirror
 * returns it — see `read-verbs.ts` on why nothing re-sorts by time. */
function Timeline({ rows }: { rows: TimelineRow[] }): JSX.Element {
  return (
    <section>
      <SectionLabel>Timeline</SectionLabel>
      {rows.length === 0 ? (
        <p className="edge-empty">Nothing mirrored yet.</p>
      ) : (
        rows.map((row) => (
          <div key={row.seq} className="edge-entry">
            <Chip>{row.type}</Chip>
            <span>{summarize(row)}</span>
          </div>
        ))
      )}
    </section>
  );
}

/** The one readable line out of a timeline payload. Falls back to the type
 * rather than to `JSON.stringify`: a raw payload dump in a narrow panel is
 * unreadable, and it is also the shape most likely to put something the
 * redaction pass removed from a SUMMARY back on screen from a nested field. */
function summarize(row: TimelineRow): string {
  const p = row.payload;
  for (const key of ['summary', 'text', 'statement', 'description', 'title'] as const) {
    const value = p[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return row.type;
}
