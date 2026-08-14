// diagnosis.service.spec.ts — 112-diagnosis-run-scope-fix (US3).
//
// isRunActive is the pure DECISION half of the fix for the review-caught
// check-then-act race in PR #1928 (see diagnosis.service.ts's doc comment
// and startRun()/withRunStartLock). It is exported and dependency-free
// specifically so this decision is unit-testable with zero mocking,
// independent of the LOCKING that makes checking it and acting on it
// atomic — that half can only be proven by a real concurrent-request test
// against real Postgres (diagnosis-run-concurrency.integration-spec.ts).
import { isRunActive } from './diagnosis.service';

describe('isRunActive', () => {
  it('is false when no run has ever started', () => {
    expect(isRunActive([{ seq: 0, type: 'incident.triggered' }])).toBe(false);
  });

  it('is true when the most recent agent.run.started has no later terminal event', () => {
    expect(
      isRunActive([
        { seq: 0, type: 'incident.triggered' },
        { seq: 1, type: 'agent.run.started' },
      ]),
    ).toBe(true);
  });

  it('is false once the run has concluded', () => {
    expect(
      isRunActive([
        { seq: 0, type: 'agent.run.started' },
        { seq: 1, type: 'agent.run.concluded' },
      ]),
    ).toBe(false);
  });

  it('is false once the run has given up', () => {
    expect(
      isRunActive([
        { seq: 0, type: 'agent.run.started' },
        { seq: 1, type: 'agent.run.gaveup' },
      ]),
    ).toBe(false);
  });

  it('is true for a SECOND started run that itself has not terminated, even after an earlier one concluded', () => {
    expect(
      isRunActive([
        { seq: 0, type: 'agent.run.started' },
        { seq: 1, type: 'agent.run.concluded' },
        { seq: 2, type: 'agent.run.started' },
      ]),
    ).toBe(true);
  });

  it('is false for an empty timeline', () => {
    expect(isRunActive([])).toBe(false);
  });

  it('ignores a terminal event that happened BEFORE the most recent start (out-of-order seq is not mistaken for termination)', () => {
    // A terminal event only counts if its seq is greater than the latest
    // agent.run.started's seq — a stale/earlier terminal row must not mask
    // a genuinely active later run.
    expect(
      isRunActive([
        { seq: 0, type: 'agent.run.gaveup' },
        { seq: 1, type: 'agent.run.started' },
      ]),
    ).toBe(true);
  });
});
