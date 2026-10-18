// App.tsx — the panel surface (Landfall Edge T053).
//
// "Timeline, presence, line claims, open decisions, and a visible stale badge
// carrying the mirror's age. Thin shell only — the war-room React surface is
// reused, not reimplemented."
//
// ⚠️ WHAT "REUSED" MEANS HERE (revised 2026-09-14,
// specs/20260914-090029-edge-desktop-parity). The panel mounts
// `@landfall/warroom-ui`'s WHOLE war-room surface — the same header, room,
// canvas, tabs and overlays `apps/web` renders — as `pages/IncidentPage.tsx`,
// and its data hooks DO run here. What changed to make that safe is the host
// `transport` (`transport.ts`): every read and write those hooks make goes to
// the daemon over the local socket (`api.request`, `room.events`), which
// holds the session, supplies the origin, and answers mirror-served reads
// without the network. Two binding rules still hold, now by construction:
//
//   • Appendix A6 — `GET …/events` is served from the LOCAL MIRROR while the
//     daemon follows the room, and the long-poll drains the mirror; a
//     control-plane partition shows as a stale badge, never a hang.
//   • `contracts/panel-daemon-ipc.md` — no verb returns a token or a
//     credential. The lib's `getAccessToken()` returns null and it never
//     needs more: the bearer is attached daemon-side.
//
// This file is the SHELL: view selection (`view-selection.ts`), the
// destinations (`navigation.ts`), the rail, and the pages. Nothing about the
// incident is rendered by hand here any more — the hand-written timeline,
// decisions panel and presence list that predated the seam were deleted with
// it (T048).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type JSX } from 'react';

import { TooltipRoot, type IncidentTab } from '@landfall/warroom-ui';
import { CommsPage, OrgDashboardPage, PostmortemPage, ContactPrompt, YourSettingsPage, type DocFrameProps } from '@landfall/org-ui';

import type { Aged, ComponentStatus } from '../../daemon/ipc/protocol';
import type { TierId } from '../../daemon/harness/discover';
import type { CliDaemonRooms } from '../../daemon/cli-daemon';
import { CliRoomsIndicator } from './CliRoomsIndicator';
import { ConnectionState } from './ConnectionState';
import { FirstRun } from './FirstRun';
import { GuardrailIndicator } from './GuardrailIndicator';
import { JoinFlow } from './JoinFlow';
import { AttachPage } from './pages/AttachPage';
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
  detachHost,
  installComponent,
  orgOpenIncident,
  orgSignIn,
  orgSignOut,
  readCliRooms,
  readComponents,
  readFrame,
  readHarnesses,
  readHarnessIcons,
  readHosts,
  readOrgSession,
  readStatus,
  type OrgSessionSummary,
  type PanelDaemonState,
  type PanelFrame,
} from './daemon';
import { Settings } from './Settings';
import { OrgSwitcher } from './OrgSwitcher';
import { Welcome } from './Welcome';
import { isAdmin, NavRail } from './NavRail';
import { selectView } from './view-selection';
import { IncidentPage } from './pages/IncidentPage';
import { destinationFromRoute, readLastDestination, routeFor, sameDestination, writeLastDestination, type Destination } from './navigation';
import type { EdgeTransport, Freshness } from './transport';
import { orgHostBindings } from './org-host';
import { useRoomTopRef } from './room-top';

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

/** The destinations `@landfall/org-ui`'s dashboard renders, and its tab for each. */
const ORG_TAB: Partial<Record<Destination['page'], 'overview' | 'incidents' | 'integrations' | 'settings' | 'grandbo' | 'architecture' | 'resources' | 'oncall'>> = {
  home: 'overview',
  incidents: 'incidents',
  integrations: 'integrations',
  grandbo: 'grandbo',
  architecture: 'architecture',
  resources: 'resources',
  oncall: 'oncall',
  settings: 'settings',
};
const ORG_PAGES: ReadonlySet<string> = new Set([...Object.keys(ORG_TAB), 'me']);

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
  /** The host transport — for the incident page's stale badge. Optional so a
   * test can render the shell without one. */
  transport?: Pick<EdgeTransport, 'subscribeFreshness' | 'getFreshness'>;
  /** A lib link asked to navigate in-app (`main.tsx`'s `handleLinkClick`). */
  onLibNavigate?(listener: (dest: Destination) => void): () => void;
}

const NO_FRESHNESS: Freshness = { servedFrom: null, freshnessMs: 0, daemonDown: false };
const noopSubscribe = (): (() => void) => () => undefined;

/** The panel. `TooltipRoot` is the one shared tooltip provider (specs/20261018-ui-overhaul,
 * research R1); a `Tooltip` with no root provides for itself, so this only shares the timing. */
export function App(props: AppProps): JSX.Element {
  return (
    <TooltipRoot>
      <PanelApp {...props} />
    </TooltipRoot>
  );
}

function PanelApp({ onJoin, transport, onLibNavigate }: AppProps): JSX.Element {
  const [state, setState] = useState<PanelDaemonState>({ kind: 'no-bridge' });
  const [frame, setFrame] = useState<Aged<PanelFrame | null> | undefined>();
  const [attachViews, setAttachViews] = useState<AttachModeView[]>([]);
  const [hostViews, setHostViews] = useState<AttachHostView[]>([]);
  const [harnessIcons, setHarnessIcons] = useState<Record<string, string>>({});
  // specs/20260914-090029-edge-desktop-parity (T090): what this install
  // carries and can install, polled with discovery so an install's progress
  // and a newly placed CLI show without a click.
  const [components, setComponents] = useState<ComponentStatus[]>([]);
  // The CLI daemon's rooms and readers (FR-012); undefined until the first poll.
  const [cliRooms, setCliRooms] = useState<CliDaemonRooms | undefined>();
  const [discoveryReady, setDiscoveryReady] = useState(false);
  const [firstRunDone, setFirstRunDone] = useState<boolean>(readFirstRunDone);
  const [orgSession, setOrgSession] = useState<OrgSessionSummary>({ signedIn: false });
  // specs/20260911-153730-org-signin-dashboard, T045-T047 (User Story 3),
  // extended 2026-09-13 into a real page-nav state (`page`) rather than a
  // single settings boolean, so Home/Attach/Settings are distinct
  // destinations behind `NavRail` instead of one long scroll. Both remain
  // per-machine, per-viewer only — never a fact the daemon's mirror depends
  // on, same reasoning `firstRunDone` above already documents.
  // Revised again 2026-09-14 (data-model §4): a `Destination` union with a
  // Back stack, so the incident is a page you can leave and return to while
  // the daemon keeps following the room (FR-016).
  const [destination, setDestinationState] = useState<Destination>(readLastDestination);
  const [backStack, setBackStack] = useState<Destination[]>([]);
  const [showOrgSwitcher, setShowOrgSwitcher] = useState(false);
  const freshness = useSyncExternalStore(transport?.subscribeFreshness ?? noopSubscribe, transport?.getFreshness ?? (() => NO_FRESHNESS));

  const navigate = useCallback((next: Destination): void => {
    setDestinationState((current) => {
      if (sameDestination(current, next)) return current;
      setBackStack((stack) => [...stack.slice(-19), current]);
      writeLastDestination(next);
      return next;
    });
  }, []);
  const goBack = useCallback((): void => {
    setBackStack((stack) => {
      const previous = stack.at(-1);
      if (!previous) return stack;
      setDestinationState(previous);
      writeLastDestination(previous);
      return stack.slice(0, -1);
    });
  }, []);
  useEffect(() => onLibNavigate?.(navigate), [onLibNavigate, navigate]);
  // ⌘[ — Back, the same key the web's browser gives it (panel-navigation §3;
  // the application menu wires the same accelerator in US3).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey && e.key === '[') {
        e.preventDefault();
        goBack();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goBack]);
  // The application menu, a `⌘n` shortcut or a notification click (T054):
  // the main process sends a destination (or the `back` sentinel); it is
  // validated through the same parser a lib link goes through, so a
  // malformed payload is ignored rather than rendered.
  useEffect(() => {
    const nav = window.landfallEdgeNav;
    if (!nav) return undefined;
    return nav.onNavigate((raw) => {
      const dest = raw as { page?: unknown } | undefined;
      if (dest?.page === 'back') {
        goBack();
        return;
      }
      if (!dest || typeof dest.page !== 'string') return;
      const parsed = destinationFromRoute(routeFor(dest as Destination));
      if (parsed) navigate(parsed);
    });
  }, [navigate, goBack]);

  const refresh = useCallback(async (): Promise<void> => {
    const [nextState, nextFrame, harnesses, hosts, icons, nextOrgSession, nextComponents, nextCliRooms] =
      await Promise.all([
        readStatus(),
        readFrame(),
        readHarnesses(),
        readHosts(),
        // Cheap on repeat: the daemon memoizes this (`harnessIcons`'s own doc
        // comment) — every poll after the first just returns the same object.
        readHarnessIcons(),
        // specs/20260911-153730-org-signin-dashboard: room-independent, polled
        // on the same local-socket cadence as everything else here — never a
        // second network client (research.md R4).
        readOrgSession(),
        readComponents(),
        // The `landfall` CLI's room daemon, as the Edge daemon last polled it
        // (specs/20260922-local-room-daemon FR-012): the same rooms and
        // cursors the person's terminal status line reads.
        readCliRooms(),
      ]);
    setState(nextState);
    setCliRooms(nextCliRooms);
    setFrame(nextFrame);
    setComponents(nextComponents);
    setAttachViews(buildAttachModeViews(harnesses, nextComponents));
    setHostViews(buildAttachHostViews(hosts));
    setHarnessIcons(icons);
    setOrgSession(nextOrgSession.value);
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
  const room = frame?.value;
  // A room the daemon follows — by `/j/<code>` or by opening an incident from
  // Home — becomes the incident destination the moment its frame arrives; a
  // room left behind (frame gone) takes the page with it.
  // Keyed on the ROOM's identity only: `⌘[` must be able to leave the page
  // while the daemon keeps following, so a destination change alone does not
  // re-run this. The current destination is read through a ref for that reason.
  const destinationRef = useRef(destination);
  destinationRef.current = destination;
  const roomIncidentId = room?.incidentId;
  const roomSlug = room?.slug;
  useEffect(() => {
    if (roomIncidentId && roomSlug && destinationRef.current.page !== 'incident') {
      navigate({ page: 'incident', slug: roomSlug, incidentId: roomIncidentId, tab: 'canvas' });
    }
  }, [roomIncidentId, roomSlug, navigate]);
  // The other direction (US5): an incident destination the daemon is not
  // following yet — a row on the Incidents page, a lib link — asks the daemon
  // to open it, so the mirror, the long-poll and the guardrails follow the
  // room the page shows. The page renders meanwhile through `api.request`.
  const wantedIncident = destination.page === 'incident' ? destination.incidentId : undefined;
  const openIncidentRef = useRef<(incidentId: string) => Promise<void>>(async () => undefined);
  useEffect(() => {
    if (!wantedIncident || wantedIncident === roomIncidentId || !orgSession.signedIn) return;
    void openIncidentRef.current(wantedIncident).catch(() => undefined);
  }, [wantedIncident, roomIncidentId, orgSession.signedIn]);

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

  // Self-install §3 (T090): accepted-then-progress; `components` on the next
  // polls is the progress, and the Minimum tier flips on its own once
  // discovery sees the managed binary.
  const onInstallCli = useCallback(
    async (harnessId: string): Promise<void> => {
      const ack = await installComponent('landfall-cli', harnessId, `panel-install-cli-${harnessId}-${Date.now()}`);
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
      // A room the daemon already follows needs no second `openIncident`.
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
  openIncidentRef.current = onOpenIncident;

  // ⚠️ EVERY HOOK ABOVE THE FIRST-RUN RETURN BELOW. These two used to sit after
  // it, so the render that finished the first run called two more hooks than
  // the one before it and React threw #310: a fresh install went blank the
  // moment Next was clicked (found live, 2026-10-18; `panel-app-hooks.spec.tsx`).
  const canGoBack = backStack.length > 0;
  // Where the war room's fixed layer starts: under the status bar (`room-top.ts`).
  const statusBarRef = useRoomTopRef();
  // Report where we are so the menu can enable/disable its items (T054).
  useEffect(() => {
    window.landfallEdgeNav?.report({
      page: destination.page,
      admin: isAdmin(orgSession),
      signedIn: orgSession.signedIn,
      canGoBack,
    });
  }, [destination.page, orgSession, canGoBack]);
  // The org-ui host's live bindings (`org-host.ts`): the pages read the
  // destination, the session and the web origin per call; `docFrame` wraps a
  // document view in this incident page (P3c).
  const patchQuery = useCallback((patch: Record<string, string | undefined>): void => {
    setDestinationState((current) => {
      const query = { ...(current.query ?? {}) };
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === '') delete query[k];
        else query[k] = v;
      }
      const next = { ...current, ...(Object.keys(query).length ? { query } : {}) } as Destination;
      if (!Object.keys(query).length) delete (next as { query?: unknown }).query;
      writeLastDestination(next);
      return next;
    });
  }, []);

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
  // multi-page flow instead of one long scroll; the rule itself moved to
  // `view-selection.ts` on 2026-09-14 so `org-picker-view.spec.tsx` can
  // drive it with fixture sessions — that file's header is the rule) ────
  const view = selectView({ orgSession, joined, destinationPage: destination.page });
  const page = destination.page;
  const inIncident = destination.page === 'incident';
  const webBase = state.kind === 'connected' ? state.status.config?.webBase : undefined;
  const viewer = state.kind === 'connected' ? state.status.viewer : undefined;
  orgHostBindings.destination = destination;
  orgHostBindings.signedIn = orgSession.signedIn;
  orgHostBindings.webBase = webBase ?? '';
  orgHostBindings.navigate = navigate;
  orgHostBindings.patchQuery = patchQuery;
  orgHostBindings.signIn = () => void onOrgSignIn();
  orgHostBindings.docFrame = ({ slug, incident, tab, doc }: DocFrameProps) => (
    <IncidentPage
      slug={slug}
      incidentId={incident}
      tab={tab}
      viewer={viewer}
      orgName={orgSession.orgName ?? null}
      freshness={freshness}
      onNavigateTab={(nextTab: IncidentTab, sub?: string) =>
        navigate({ page: 'incident', slug, incidentId: incident, tab: nextTab, ...(sub ? { sub } : {}) })
      }
      doc={doc}
    />
  );

  // An `external` rail item (none today; US5 brought every page inside): the
  // same page on the web, through the host's window-open handler (`panel/main.ts`).
  const openOnWeb = (page: Destination['page']): void => {
    if (!webBase || !orgSession.orgSlug) return;
    const slug = encodeURIComponent(orgSession.orgSlug);
    const path: Record<string, string> = {
      incidents: `/?org=1&slug=${slug}&tab=incidents`,
      integrations: `/?integrations=1&slug=${slug}`,
      grandbo: `/?org=1&slug=${slug}&tab=grandbo`,
      architecture: `/?org=1&slug=${slug}&tab=architecture`,
      settings: `/?security=1&slug=${slug}`,
      me: `/?me=1&slug=${slug}`,
    };
    window.open(`${webBase.replace(/\/+$/, '')}${path[page] ?? `/?org=1&slug=${slug}`}`, '_blank', 'noopener');
  };

  // The organization's pages run flush to the window's right edge and start at the rail, as they
  // do on the web: the page's own header and body carry the gutter (`--page-pad-x`), so Edge adds
  // none around it, and the shared Settings layout gets the width it needs for its side navigation
  // (specs/20261018-ui-overhaul; `rail-width.ts`). The rooms and the Edge-only pages keep theirs.
  const flushOrgPage = view === 'shell' && !inIncident && ORG_PAGES.has(page) && orgSession.signedIn && Boolean(orgSession.orgSlug);

  return (
    <div className={flushOrgPage ? 'edge-panel edge-panel--flush' : 'edge-panel'}>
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
      <div className="edge-status-bar" ref={statusBarRef}>
        <ConnectionState state={state} />
        <CliRoomsIndicator rooms={cliRooms} />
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
        <div className={flushOrgPage ? 'edge-shell edge-shell--flush' : 'edge-shell'} data-can-go-back={canGoBack}>
          <NavRail
            destination={destination}
            onNavigate={(next) => navigate({ page: next } as Destination)}
            onOpenExternal={openOnWeb}
            session={orgSession}
            onOpenOrgSwitcher={() => setShowOrgSwitcher(true)}
            onSignIn={orgSession.signedIn ? undefined : onOrgSignIn}
            inRoom={inIncident}
          />
          <div
            // One scroll pane per destination: the pane used to outlive the
            // page, so a page opened after scrolling a long one started part
            // way down, its first row under the header (found live,
            // 2026-10-18). A filter or a search on the same page keeps it.
            key={inIncident ? 'incident' : page}
            className={
              inIncident
                ? 'edge-shell__content edge-shell__content--incident'
                : ORG_PAGES.has(page)
                  ? 'edge-shell__content edge-shell__content--org'
                  : 'edge-shell__content'
            }
          >
            {inIncident && destination.page === 'incident' ? (
              destination.tab === 'postmortem' ? (
                <PostmortemPage slug={destination.slug} incident={destination.incidentId} />
              ) : destination.tab === 'comms' || destination.tab === 'status' ? (
                // T044: the retired Status tab is Comms on its Sent view. `status` can still arrive
                // from an older stored destination; a `view` in the destination's query is the page's own choice.
                <CommsPage
                  slug={destination.slug}
                  incident={destination.incidentId}
                  initialView={
                    destination.query?.view === 'draft' || destination.query?.view === 'sent'
                      ? destination.query.view
                      : destination.tab === 'status'
                        ? 'sent'
                        : undefined
                  }
                />
              ) : (
                <IncidentPage
                  slug={destination.slug}
                  incidentId={destination.incidentId}
                  tab={destination.tab}
                  {...(destination.sub ? { sub: destination.sub } : {})}
                  viewer={viewer}
                  orgName={orgSession.orgName ?? null}
                  freshness={freshness}
                  onNavigateTab={(tab: IncidentTab, sub?: string) =>
                    navigate({ page: 'incident', slug: destination.slug, incidentId: destination.incidentId, tab, ...(sub ? { sub } : {}) })
                  }
                />
              )
            ) : page === 'attach' ? (
              /* FR-033 / FR-043 / US4: how Landfall attaches, per harness, as a
                 grid of tiles with a sheet per tile (`pages/AttachPage.tsx`).
                 Attaching is a machine-level choice, not an incident-level
                 one — reachable here regardless of sign-in state. */
              <AttachPage
                views={attachViews}
                hosts={hostViews}
                attached={attached}
                icons={harnessIcons}
                ready={discoveryReady}
                daemonAbsent={state.kind !== 'connected'}
                components={components}
                onInstallCli={onInstallCli}
                onAttach={onAttachHarness}
                onAttachHost={async (hostId) => {
                  assertAttachAccepted(await attachHost(hostId, `panel-attach-host-${hostId}-${Date.now()}`));
                  await refresh();
                }}
                onDetachHost={async (hostId) => {
                  await detachHost(hostId, `panel-detach-host-${hostId}-${Date.now()}`);
                  await refresh();
                }}
              />
            ) : page === 'app-settings' ? (
              <Settings
                session={orgSession}
                config={state.kind === 'connected' ? state.status.config : undefined}
                onSignIn={onOrgSignIn}
                onSignOut={onOrgSignOut}
                onOpenOrgSwitcher={() => setShowOrgSwitcher(true)}
              />
            ) : orgSession.signedIn && orgSession.orgSlug ? (
              /* US5: the organization's pages — the SAME components the web
                 renders (`@landfall/org-ui`), through the org host
                 (`org-host.ts`): every read and write goes through
                 `api.request`, every link is an in-app destination. */
              page === 'me' ? (
                <>
                  <YourSettingsPage slug={orgSession.orgSlug} tab={destination.query?.tab ?? null} />
                  <ContactPrompt slug={orgSession.orgSlug} hidden={destination.query?.tab === 'contact'} />
                </>
              ) : (
                <>
                  {/* specs/20261017-oncall-contact-details (S2): the same
                      reminder banner as the web shell; banner only. */}
                  <ContactPrompt slug={orgSession.orgSlug} />
                  <OrgDashboardPage slug={orgSession.orgSlug} tab={ORG_TAB[page] ?? 'overview'} />
                  {page === 'home' ? <JoinFlow onJoin={onJoin} /> : null}
                </>
              )
            ) : (
              /* Signed out (a guest joined by link, then left the room): the
                 org pages need an organization session. */
              <JoinFlow onJoin={onJoin} />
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
