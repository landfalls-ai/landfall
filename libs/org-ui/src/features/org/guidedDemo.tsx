// guidedDemo.tsx — the Home page's guided-demo affordances, specs/20261018-ui-overhaul
// (T051, FR-022, review "Home"). The card used to lead every visit, including
// a returning user's, with a four-line paragraph and a "Replay" button nobody
// needed twice. Now:
//
//   - first run (this org never seeded a demo): a one-line strip with "Start the
//     guided demo";
//   - in progress: a one-line strip with a way back into its war room (#1241:
//     the full instructions live only there, never floating over org pages);
//   - finished or skipped: nothing on the page. Replaying is one entry in the
//     header's "More actions" menu, and it runs exactly what the card's button
//     ran (`startDemo`, then straight into the new room, #985).
//
// `guidedDemoState` is the pure decision so each case is tested without a render.
import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, InfoTip, LinkButton } from '@landfall/warroom-ui';
import { getDemoStatus, startDemo, type DemoStatus } from '../../api';
import { href, navigate } from '../../host';

export type GuidedDemoState =
  /** Not known yet, or the read failed: show nothing rather than guess. */
  | { kind: 'unknown' }
  /** This organization has never seeded a guided demo (`demo === null`, #983). */
  | { kind: 'first-run' }
  /** A demo room exists and is not archived. */
  | { kind: 'in-progress'; incidentId: string }
  /** One ran before and was completed or skipped (`status === 'archived'`). */
  | { kind: 'finished' };

/** `data` is the `getDemoStatus` answer: `undefined` while loading or after an error. */
export function guidedDemoState(data: DemoStatus | null | undefined): GuidedDemoState {
  if (data === undefined) return { kind: 'unknown' };
  if (data === null) return { kind: 'first-run' };
  if (data.status !== 'archived') return { kind: 'in-progress', incidentId: data.incidentId };
  return { kind: 'finished' };
}

export interface GuidedDemo {
  state: GuidedDemoState;
  /** Spin up a new simulated incident and land in its room. */
  start(): void;
  starting: boolean;
  error: string | null;
}

/**
 * The demo's status read and its start call, shared by the strip and the header
 * menu so "Replay" and "Start" mean one thing. `enabled` keeps the read off the
 * tabs that never show it. The query key is the one Settings → Members already
 * reads for its invite gate, so the two share one cache entry.
 */
export function useGuidedDemo(slug: string, enabled: boolean): GuidedDemo {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['demo-status', slug],
    queryFn: () => getDemoStatus(slug),
    enabled,
  });
  const mutation = useMutation({
    mutationFn: () => startDemo(slug),
    // #985: land in the actual war room, not back on this static dashboard.
    onSuccess: ({ incidentId }) => {
      void queryClient.invalidateQueries({ queryKey: ['demo-status', slug] });
      navigate(href.warroom(slug, incidentId));
    },
  });
  return {
    state: guidedDemoState(query.data),
    start: () => mutation.mutate(),
    starting: mutation.isPending,
    error: mutation.isError ? (mutation.error as Error).message : null,
  };
}

const ABOUT_THE_DEMO =
  'Spin up a safe, simulated incident and walk a teammate through connecting their CLI and coding agent. ' +
  'It is the same tour new organizations get on day one.';

/** The one-line strip above the Home numbers: first run or a demo in progress only. */
export function GuidedDemoStrip({
  slug,
  demo,
  readOnly = false,
}: {
  slug: string;
  demo: GuidedDemo;
  /** A viewer cannot start a demo, so the first-run offer is not shown. A demo in progress still links to its room, which they can read. */
  readOnly?: boolean;
}): React.ReactElement | null {
  const { state } = demo;
  if (state.kind === 'in-progress') {
    return (
      <div className="od-demo-strip" data-testid="guided-demo-strip">
        <span className="od-demo-strip-title">Guided demo in progress</span>
        <span className="od-muted od-demo-strip-text">
          Your simulated incident is waiting in its war room.
        </span>
        <LinkButton variant="primary" small href={href.warroom(slug, state.incidentId)}>
          Resume the guided demo →
        </LinkButton>
      </div>
    );
  }
  if (state.kind === 'first-run' && !readOnly) {
    return (
      <div className="od-demo-strip" data-testid="guided-demo-strip">
        <span className="od-demo-strip-title">Guided demo</span>
        <span className="od-muted od-demo-strip-text">Try a simulated incident first.</span>
        <InfoTip label="About the guided demo">{ABOUT_THE_DEMO}</InfoTip>
        <Button variant="outline" small onClick={demo.start} busy={demo.starting}>
          {demo.starting ? 'Starting…' : 'Start the guided demo'}
        </Button>
      </div>
    );
  }
  return null;
}
