// demoProgress.test.ts: the truthfulness rules behind the demo funnel events
// (2026-08-17). See demoProgress.ts's header for why these are pure functions.
import { justCompleted, newlyCompletedSteps, stepsCompleted } from './demoProgress';

const none = { localstackConfirmed: false, agentConnected: false };
const cliOnly = { localstackConfirmed: true, agentConnected: false };
const agentOnly = { localstackConfirmed: false, agentConnected: true };
const both = { localstackConfirmed: true, agentConnected: true };

describe('newlyCompletedSteps', () => {
  it('reports a step exactly when it flips from not-done to done', () => {
    expect(newlyCompletedSteps(none, cliOnly)).toEqual(['localstack']);
    expect(newlyCompletedSteps(none, agentOnly)).toEqual(['agent']);
    expect(newlyCompletedSteps(cliOnly, both)).toEqual(['agent']);
  });

  it('reports both when both flip in one observation (a slow poll)', () => {
    expect(newlyCompletedSteps(none, both)).toEqual(['localstack', 'agent']);
  });

  it('never re-announces a step that was already done', () => {
    expect(newlyCompletedSteps(cliOnly, cliOnly)).toEqual([]);
    expect(newlyCompletedSteps(both, both)).toEqual([]);
  });

  it('reports nothing on the first observation, even when steps are already done', () => {
    // An already-done step on mount was counted by an earlier mount or
    // predates the instrumentation, firing again would double-count.
    expect(newlyCompletedSteps(null, both)).toEqual([]);
    expect(newlyCompletedSteps(null, cliOnly)).toEqual([]);
  });
});

describe('justCompleted', () => {
  it('fires exactly on the transition into the both-connected state', () => {
    expect(justCompleted(cliOnly, both)).toBe(true);
    expect(justCompleted(agentOnly, both)).toBe(true);
    expect(justCompleted(none, both)).toBe(true);
  });

  it('does not fire while incomplete, on a steady state, or on first observation', () => {
    expect(justCompleted(none, cliOnly)).toBe(false);
    expect(justCompleted(both, both)).toBe(false);
    expect(justCompleted(null, both)).toBe(false);
  });
});

describe('stepsCompleted', () => {
  it('counts the actual connection state, never a literal', () => {
    expect(stepsCompleted(none)).toBe(0);
    expect(stepsCompleted(cliOnly)).toBe(1);
    expect(stepsCompleted(agentOnly)).toBe(1);
    expect(stepsCompleted(both)).toBe(2);
  });
});
