// DemoWizard — feature 036 US2: progressive disclosure, in order — here is your
// environment, here is what appears to be wrong, this is simulated/safe to
// explore, connect your CLI and your agent (US3, embedded below), both
// connected → the investigation starts in this very room. It does NOT narrate
// investigation findings itself (that's the room's own agent, US4).
// "Invite your team" is never shown from here (FR-006) — that surfaces inside
// the room only once US4 completes or the demo is skipped.
//
// Issue #985 made this non-blocking; issues #1241/#996 finished the thought:
// it used to be a floating, corner-docked overlay mounted on BOTH the org
// dashboard and the war room, which meant it followed the user onto
// Integrations/Settings (covering real form fields) and kept minting
// share links from pages that had nothing to do with the demo. It is now an
// ordinary card INSIDE the war-room canvas (`CanvasPanel`'s wall — the same
// surface every other piece of room content renders on), mounted only for the
// demo incident itself:
//   - `incidentId` scopes it: it renders only in the demo incident's own room,
//     so navigating anywhere else removes it by construction;
//   - it disappears once both connections are live (#996) — from that moment
//     the room's own investigation output is the guidance;
//   - no Escape handler: that was an overlay convention, and a global keydown
//     that archives an incident is a stray-keypress hazard on a canvas card.
// The org dashboard's affordance is `GuidedDemoPrompt`'s small resume link,
// never this full panel.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { getDemoStatus, confirmDemoLocalstack, finishDemo } from '../../api';
import { track } from '../../analytics/client';
import {
  justCompleted,
  newlyCompletedSteps,
  stepsCompleted,
  type DemoConnectionState,
} from './demoProgress';
import { ConnectLocalStackStep } from './ConnectLocalStackStep';
import { ConnectAgentStep } from './ConnectAgentStep';
// This wizard renders RoomPanel/CanvasPanel too (see WarRoomPage.tsx's own
// import for the full story of why this is needed at all) — if this ends up
// in a different lazy-loaded chunk than WarRoomPage, it needs its own copy
// of the import rather than relying on WarRoomPage having already loaded it.
import '@landfall/warroom-ui/src/warroom/warroom.css';
import './demo-wizard.css';

const POLL_MS = 3000;

export function DemoWizard({
  slug,
  incidentId,
}: {
  slug: string;
  /** The incident whose room this card is rendered in — the card shows only
   * when it IS the org's active demo incident (#1241). */
  incidentId: string;
}): React.ReactElement | null {
  const [dismissed, setDismissed] = React.useState(false);
  const [localstackConfirming, setLocalstackConfirming] = React.useState(false);
  const [skipping, setSkipping] = React.useState(false);

  const statusQuery = useQuery({
    queryKey: ['demo-status', slug],
    queryFn: () => getDemoStatus(slug),
    refetchInterval: (query) => {
      const d = query.state.data;
      if (!d || d.status === 'archived' || d.incidentId !== incidentId) return false;
      return d.connection.investigationStarted ? false : POLL_MS;
    },
  });

  const demo = statusQuery.data;
  const bothConnected = Boolean(
    demo && demo.connection.localstackConfirmed && demo.connection.agentConnected,
  );

  // ── Demo funnel analytics (2026-08-17) ──────────────────────────────────
  // The wizard's own poll is the one place its progress is observable from
  // the tab that renders it, so the transitions are read off successive poll
  // results. Only transitions OBSERVED in this mount fire (see
  // demoProgress.ts for the exact rules and why). An already-done step on
  // mount is never re-announced. A step completed with the tab closed goes
  // unrecorded: an accepted undercount for a browser-owned event, and the
  // server-owned `edge_agent.joined` still covers the agent half durably.
  const prevConnectionRef = React.useRef<DemoConnectionState | null>(null);
  React.useEffect(() => {
    if (!demo || demo.status === 'archived') return;
    const current: DemoConnectionState = {
      localstackConfirmed: demo.connection.localstackConfirmed,
      agentConnected: demo.connection.agentConnected,
    };
    for (const step of newlyCompletedSteps(prevConnectionRef.current, current)) {
      track('demo.step_completed', { step });
    }
    if (justCompleted(prevConnectionRef.current, current)) {
      track('demo.completed', {});
    }
    prevConnectionRef.current = current;
  }, [demo]);
  const visible =
    !dismissed &&
    !statusQuery.isLoading &&
    !!demo &&
    demo.status !== 'archived' &&
    demo.incidentId === incidentId &&
    // #996: once the agent has joined (and the CLI is confirmed) the
    // investigation is starting in this room — the room itself takes over.
    !bothConnected;

  const onLocalstackReachable = React.useCallback(() => {
    if (!demo || localstackConfirming || demo.connection.localstackConfirmed) return;
    setLocalstackConfirming(true);
    confirmDemoLocalstack(slug, demo.incidentId)
      .catch(() => undefined)
      .finally(() => {
        setLocalstackConfirming(false);
        void statusQuery.refetch();
      });
  }, [demo, localstackConfirming, slug, statusQuery]);

  // The one exit that changes server state: archives the demo incident.
  // Reused by the close (×) button and the "Skip" link (#985 — more than one
  // way out), both leaving the demo in the same well-understood "skipped"
  // state (#983 relies on this being the one and only skip path).
  const skip = React.useCallback(async (): Promise<void> => {
    if (!demo || skipping) return;
    setSkipping(true);
    try {
      await finishDemo(slug, demo.incidentId, 'skipped');
      // Recorded only once the server actually archived the demo, with the
      // truthful step count at that moment, never a literal (the old
      // `onboarding.skipped` hardcoded `steps_completed: 0`).
      track('demo.skipped', {
        steps_completed: stepsCompleted({
          localstackConfirmed: demo.connection.localstackConfirmed,
          agentConnected: demo.connection.agentConnected,
        }),
      });
    } finally {
      setSkipping(false);
      setDismissed(true);
    }
  }, [demo, skipping, slug]);

  if (!visible || !demo) return null;

  const { connection } = demo;

  return (
    <section className="demo-wizard-card" aria-label="Guided demo">
      <button
        type="button"
        className="demo-close-btn"
        aria-label="Close guided demo"
        onClick={() => void skip()}
      >
        ×
      </button>
      <p className="demo-eyebrow">Guided demo — safe to explore</p>
      <h2 className="demo-h2">We seeded a real environment for you</h2>
      <p className="demo-step-copy">
        Your organization just got a hosted, real (LocalStack-emulated) AWS environment — not a
        script. Something in it looks broken: a service is throwing 5xxs after a recent deploy.
      </p>
      <p className="demo-step-copy">
        This incident is simulated and fully safe to explore — nothing here executes against real
        infrastructure, and it never counts toward your org&apos;s metrics.
      </p>

      <p className="demo-step-copy">
        Connect your own CLI and your own coding agent below — the investigation starts in this
        room the moment both are live.
      </p>
      <ConnectLocalStackStep
        confirmed={connection.localstackConfirmed}
        onReachable={onLocalstackReachable}
      />
      <ConnectAgentStep slug={slug} incidentId={demo.incidentId} connected={connection.agentConnected} />

      <div className="demo-actions">
        <button type="button" className="demo-skip-btn" onClick={() => void skip()} disabled={skipping}>
          {skipping ? 'Skipping…' : 'Skip the guided demo'}
        </button>
      </div>
    </section>
  );
}
