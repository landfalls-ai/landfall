import { assertFreshnessHonesty } from './a4-freshness-honesty';
import { incident27RedRun } from './fixtures';

describe('A4 — freshness-badge honesty (FR-011)', () => {
  it('FAILS against incident #27\'s real shape: rendered widgets with no moduleId', () => {
    const result = assertFreshnessHonesty(incident27RedRun());
    expect(result.verdict).toBe('fail');
    expect(result.shortfall).toContain('structurally invisible to the live-refresh gate');
    expect(result.evidence.seq).toBe(25); // the first offending widget, w-status
  });

  it('PASSes when every rendered widget carries a moduleId', () => {
    const run = incident27RedRun();
    for (const e of run.events) {
      if (e.type === 'agent.widget.executed') (e.payload as Record<string, unknown>).moduleId = 'mod-123';
    }
    const result = assertFreshnessHonesty(run);
    expect(result.verdict).toBe('pass');
  });

  it('PASSes when no widgets were posted at all', () => {
    const run = incident27RedRun();
    run.events = run.events.filter((e) => e.type !== 'agent.widget.executed');
    const result = assertFreshnessHonesty(run);
    expect(result.verdict).toBe('pass');
  });
});
