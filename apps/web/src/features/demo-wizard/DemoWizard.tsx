// DemoWizard — feature 036 US2: progressive disclosure, in order — here is your
// environment, here is what appears to be wrong, this is simulated/safe to
// explore, connect your CLI and your agent (US3, embedded below), both
// connected → entering the war room. Ends at the war-room door; it does NOT
// narrate investigation findings itself (that's the room's own agent, US4).
// "Invite your team" is never shown from here (FR-006) — that surfaces inside
// the room only once US4 completes or the demo is skipped.
//
// Issue #985: this used to be a full-screen, backdrop-blocking modal with a
// single small "Skip" text link as its only exit — Escape/backdrop-click did
// nothing, and the overlay intercepted pointer events for the entire app
// underneath it (sidebar nav included). It is now a small, corner-docked,
// non-blocking panel: it never covers more than its own card, so nothing
// underneath it is ever unclickable, and it can be dismissed via a close
// button or Escape, not just the skip link. Landing in the war room is also
// no longer gated behind finishing or explicitly skipping the wizard — this
// mounts on the war room page itself (`WarRoomPage`) rather than only on the
// static Home dashboard, so "start"/"skip" both leave the user inside the
// actual incident, never dumped back on a static screen.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { getDemoStatus, confirmDemoLocalstack, finishDemo } from '../../api';
import { href } from '../../app/routes';
import { handleLinkClick } from '../../app/navigate';
import { ConnectLocalStackStep } from './ConnectLocalStackStep';
import { ConnectAgentStep } from './ConnectAgentStep';
import './demo-wizard.css';

const POLL_MS = 3000;

export function DemoWizard({ slug }: { slug: string }): React.ReactElement | null {
  const [dismissed, setDismissed] = React.useState(false);
  const [localstackConfirming, setLocalstackConfirming] = React.useState(false);
  const [skipping, setSkipping] = React.useState(false);

  const statusQuery = useQuery({
    queryKey: ['demo-status', slug],
    queryFn: () => getDemoStatus(slug),
    refetchInterval: (query) => {
      const d = query.state.data;
      if (!d || d.status === 'archived') return false;
      return d.connection.investigationStarted ? false : POLL_MS;
    },
  });

  const demo = statusQuery.data;
  const visible = !dismissed && !statusQuery.isLoading && !!demo && demo.status !== 'archived';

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
  // Reused by the close (×) button and Escape, not just the "Skip" link, so
  // there's more than one hard-to-find way out (#985) — all three leave the
  // demo in the same well-understood "skipped" state (#983 relies on this
  // being the one and only skip path).
  const skip = React.useCallback(async (): Promise<void> => {
    if (!demo || skipping) return;
    setSkipping(true);
    try {
      await finishDemo(slug, demo.incidentId, 'skipped');
    } finally {
      setSkipping(false);
      setDismissed(true);
    }
  }, [demo, skipping, slug]);

  // Escape dismisses like the close button, but only while the panel is
  // actually shown — a stray keypress elsewhere in the app should not fire
  // an archive call for a wizard nobody is looking at.
  React.useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') void skip();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [visible, skip]);

  if (!visible || !demo) return null;

  const { connection } = demo;
  const bothConnected = connection.localstackConfirmed && connection.agentConnected;
  const warroomHref = href.warroom(slug, demo.incidentId);

  return (
    // Deliberately NOT `inset: 0` / a full-screen backdrop — see the header
    // comment. `aria-modal="false"` is accurate, not just decorative: this
    // panel never traps focus or blocks interaction with the rest of the page.
    <div className="demo-wizard-panel" role="dialog" aria-modal="false" aria-label="Guided demo">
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

      {!bothConnected && (
        <>
          <p className="demo-step-copy">
            Connect your own CLI and your own coding agent below — the investigation starts the
            moment both are live.
          </p>
          <ConnectLocalStackStep
            confirmed={connection.localstackConfirmed}
            onReachable={onLocalstackReachable}
          />
          <ConnectAgentStep slug={slug} incidentId={demo.incidentId} connected={connection.agentConnected} />
        </>
      )}

      {bothConnected && !connection.investigationStarted && (
        <p className="demo-status">Both connected — starting the investigation…</p>
      )}

      {connection.investigationStarted && (
        <p className="demo-status demo-status--ok">
          ✓ Both connected. Your agent is investigating alongside you now.
        </p>
      )}

      <div className="demo-actions">
        <a className="demo-enter-btn" href={warroomHref} onClick={(e) => handleLinkClick(e, warroomHref)}>
          Enter the war room →
        </a>
        <button type="button" className="demo-skip-btn" onClick={() => void skip()} disabled={skipping}>
          {skipping ? 'Skipping…' : 'Skip the guided demo'}
        </button>
      </div>
    </div>
  );
}
