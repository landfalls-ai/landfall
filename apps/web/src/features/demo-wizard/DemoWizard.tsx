// DemoWizard — feature 036 US2: progressive disclosure, in order — here is your
// environment, here is what appears to be wrong, this is simulated/safe to
// explore, connect your CLI and your agent (US3, embedded below), both
// connected → entering the war room. Ends at the war-room door; it does NOT
// narrate investigation findings itself (that's the room's own agent, US4).
// "Invite your team" is never shown from here (FR-006) — that surfaces inside
// the room only once US4 completes or the demo is skipped.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { getDemoStatus, confirmDemoLocalstack, finishDemo } from '../../api';
import { href } from '../../app/routes';
import { ConnectLocalStackStep } from './ConnectLocalStackStep';
import { ConnectAgentStep } from './ConnectAgentStep';
import './demo-wizard.css';

const POLL_MS = 3000;

export function DemoWizard({ slug }: { slug: string }): React.ReactElement | null {
  const [dismissed, setDismissed] = React.useState(false);
  const [localstackConfirming, setLocalstackConfirming] = React.useState(false);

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

  const skip = async (): Promise<void> => {
    if (!demo) return;
    try {
      await finishDemo(slug, demo.incidentId, 'skipped');
    } finally {
      setDismissed(true);
    }
  };

  if (dismissed || statusQuery.isLoading) return null;
  if (!demo || demo.status === 'archived') return null;

  const { connection } = demo;
  const bothConnected = connection.localstackConfirmed && connection.agentConnected;

  return (
    <div className="demo-wizard-overlay" role="dialog" aria-label="Guided demo">
      <div className="demo-wizard-panel">
        <p className="demo-eyebrow">Guided demo — safe to explore</p>
        <h2 className="demo-h2">We seeded a real environment for you</h2>
        <p className="demo-step-copy">
          Your organization just got a hosted, real (LocalStack-emulated) AWS environment — not a
          script. Something in it looks broken: a service is throwing 5xxs after a recent deploy.
        </p>
        <p className="demo-step-copy">
          This incident is simulated and fully safe to explore — nothing here executes against
          real infrastructure, and it never counts toward your org&apos;s metrics.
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
          <>
            <p className="demo-status demo-status--ok">
              ✓ Both connected. Your agent is investigating alongside you now.
            </p>
            <a className="demo-enter-btn" href={href.warroom(slug, demo.incidentId)}>
              Enter the war room →
            </a>
          </>
        )}

        <button type="button" className="demo-skip-btn" onClick={() => void skip()}>
          Skip the guided demo
        </button>
      </div>
    </div>
  );
}
