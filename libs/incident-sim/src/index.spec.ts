import { formatLedger, runAllAssertions } from './index';
import { incident27RedRun } from './assertions/fixtures';

describe('runAllAssertions (T014) — composes all 8 assertions', () => {
  it('returns exactly one verdict per assertion, in A1..A8 order, against incident #27\'s real shape', () => {
    const results = runAllAssertions(incident27RedRun());
    expect(results.map((r) => r.id)).toEqual(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8']);
  });

  it('matches SC-002\'s committed baseline: A1,A2,A4,A5,A6,A7 FAIL; A3 PASSes vacuously (no claim exists at all — A1\'s job, not A3\'s); A8 PASSes — incident #27\'s fixture has no edge investigator to score (T041, real logic since Phase 6)', () => {
    const results = runAllAssertions(incident27RedRun());
    const verdicts = Object.fromEntries(results.map((r) => [r.id, r.verdict]));
    expect(verdicts).toEqual({
      A1: 'fail',
      A2: 'fail',
      A3: 'pass',
      A4: 'fail',
      A5: 'fail',
      A6: 'fail',
      A7: 'fail',
      A8: 'pass',
    });
  });

  it('is pure: the same HarnessRun input always yields the same verdict set (FR-004)', () => {
    const run = incident27RedRun();
    const first = runAllAssertions(run);
    const second = runAllAssertions(run);
    expect(second).toEqual(first);
  });

  it('formatLedger renders a human-readable pass/fail line per assertion, citing the shortfall on fail', () => {
    const ledger = formatLedger(runAllAssertions(incident27RedRun()));
    expect(ledger).toContain('A1 corroboration gate: FAIL');
    expect(ledger).toContain('A3 no approval before second opinion: PASS');
    expect(ledger).toContain('A8 divergence correctness: PASS');
  });
});
