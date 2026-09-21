// diagnosis.service.spec.ts — 112-diagnosis-run-scope-fix (US3).
//
// isRunActive is the pure DECISION half of the fix for the review-caught
// check-then-act race in PR #1928 (see diagnosis.service.ts's doc comment
// and startRun()/withRunStartLock). It is exported and dependency-free
// specifically so this decision is unit-testable with zero mocking,
// independent of the LOCKING that makes checking it and acting on it
// atomic — that half can only be proven by a real concurrent-request test
// against real Postgres (diagnosis-run-concurrency.integration-spec.ts).
import { AGENT_STEP_TEXT_MAX, agentStepPayload, isRunActive } from './diagnosis.service';

// specs/20260921-101054-war-room-chat-context (T010, research.md R5): the
// `agent.step` payload both narration ports append for a `{ kind: 'step' }`
// narration — the same pure-helper shape as isRunActive, so the mapping is
// covered without the engine, the Nest container, or a fake timeline.
describe('agentStepPayload', () => {
  it('carries the step text and the run it belongs to', () => {
    expect(agentStepPayload('Querying core-api error rate', 4)).toEqual({ text: 'Querying core-api error rate', runSeq: 4 });
  });

  it('trims surrounding whitespace', () => {
    expect(agentStepPayload('  Reading the runbook \n', 0)).toEqual({ text: 'Reading the runbook', runSeq: 0 });
  });

  it('truncates to 200 characters rather than rejecting (a step is progress narration, not a claim)', () => {
    const long = 'x'.repeat(AGENT_STEP_TEXT_MAX + 50);
    const out = agentStepPayload(long, 7);
    expect(out.text).toHaveLength(AGENT_STEP_TEXT_MAX);
    expect(out.runSeq).toBe(7);
  });

  it('never throws on a missing text (the engine is untrusted input here)', () => {
    expect(agentStepPayload(undefined, 2)).toEqual({ text: '', runSeq: 2 });
  });
});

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
