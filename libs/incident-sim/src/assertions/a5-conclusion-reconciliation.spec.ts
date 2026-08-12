import { assertConclusionReconciliation } from './a5-conclusion-reconciliation';
import { ev, incident27RedRun } from './fixtures';

describe('A5 — conclusion reconciliation (FR-012)', () => {
  it('FAILS against incident #27\'s real shape: agent.run.concluded (seq 30) never revisited despite edge.finding at seq 127', () => {
    const result = assertConclusionReconciliation(incident27RedRun());
    expect(result.verdict).toBe('fail');
    expect(result.evidence.seq).toBe(127);
    expect(result.shortfall).toContain('never revisited');
  });

  it('PASSes when a status.changed (or a fresh agent.run.concluded) follows the later finding', () => {
    const run = incident27RedRun();
    run.events.push(ev(130, 'status.changed', { phase: 'reconciled' }, '2026-08-11T22:44:00.000Z'));
    const result = assertConclusionReconciliation(run);
    expect(result.verdict).toBe('pass');
  });

  it('PASSes when no later finding ever contradicts the conclusion', () => {
    const run = incident27RedRun();
    run.events = run.events.filter((e) => e.type !== 'edge.finding');
    const result = assertConclusionReconciliation(run);
    expect(result.verdict).toBe('pass');
  });

  it('PASSes when the run never concluded at all', () => {
    const run = incident27RedRun();
    run.events = run.events.filter((e) => e.type !== 'agent.run.concluded');
    const result = assertConclusionReconciliation(run);
    expect(result.verdict).toBe('pass');
  });
});
