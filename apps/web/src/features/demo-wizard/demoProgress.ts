// demoProgress.ts: the pure "what just happened in the guided demo?" decisions
// behind the wizard's analytics (2026-08-17 activation instrumentation).
//
// Split out of DemoWizard.tsx for the same reason identifyDecision.ts exists:
// the component transitively reaches `apps/web/src/api` (which reads
// `import.meta.env` at module scope and is therefore untestable under this
// app's Jest config; see jest.config.ts's header), while these functions are
// plain data-in data-out and get real unit tests.
//
// The rules encoded here keep the events truthful rather than merely present:
//   - a step counts as completed only on a TRANSITION observed in this mount
//     (prev known, was false, now true). A wizard that mounts with a step
//     already done does not re-announce it: that completion was either
//     counted by an earlier mount or predates the instrumentation, and firing
//     again would double-count.
//   - `demo.completed` likewise fires only when the both-connected state is
//     newly true relative to an observed previous state.
//   - `steps_completed` on a skip is computed from the wizard's actual
//     connection state at that moment (0, 1 or 2) and never a literal, which is
//     exactly what was wrong with the old `onboarding.skipped` payload.

import type { DemoStep } from '../../analytics/events';

export interface DemoConnectionState {
  localstackConfirmed: boolean;
  agentConnected: boolean;
}

/** Steps that flipped from not-done to done between two observations. */
export function newlyCompletedSteps(
  prev: DemoConnectionState | null,
  next: DemoConnectionState,
): DemoStep[] {
  if (!prev) return [];
  const steps: DemoStep[] = [];
  if (!prev.localstackConfirmed && next.localstackConfirmed) steps.push('localstack');
  if (!prev.agentConnected && next.agentConnected) steps.push('agent');
  return steps;
}

/** True exactly when both connections became live at this observation. */
export function justCompleted(prev: DemoConnectionState | null, next: DemoConnectionState): boolean {
  if (!prev) return false;
  const wasComplete = prev.localstackConfirmed && prev.agentConnected;
  const isComplete = next.localstackConfirmed && next.agentConnected;
  return isComplete && !wasComplete;
}

/** The truthful `steps_completed` count for a skip. */
export function stepsCompleted(state: DemoConnectionState): number {
  return (state.localstackConfirmed ? 1 : 0) + (state.agentConnected ? 1 : 0);
}
