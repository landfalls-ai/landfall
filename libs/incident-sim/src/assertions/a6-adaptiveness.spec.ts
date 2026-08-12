import { assertAdaptiveness } from './a6-adaptiveness';
import { incident27RedRun } from './fixtures';

describe('A6 — investigation adaptiveness (FR-013)', () => {
  it('FAILS against incident #27\'s real shape: the hypothesis cites 2 erroring + 1 denied resource as supporting evidence', () => {
    const result = assertAdaptiveness(incident27RedRun());
    expect(result.verdict).toBe('fail');
    expect(result.evidence.seq).toBe(20); // agent.hypothesis.raised
    expect(result.shortfall).toMatch(/cloudfront\/errorlogs|deploy\/changes|coralogix\/query/);
  });

  it('PASSes when the hypothesis cites only resources that queried cleanly', () => {
    const run = incident27RedRun();
    const hyp = run.events.find((e) => e.type === 'agent.hypothesis.raised')!;
    (hyp.payload as Record<string, unknown>).evidence = ['cloudfront/5xxErrorRate', 'origin/p99', 'alb/HealthyHostCount'];
    const result = assertAdaptiveness(run);
    expect(result.verdict).toBe('pass');
  });

  it('PASSes when no query ever errored/was denied/was empty', () => {
    const run = incident27RedRun();
    for (const e of run.events) {
      if (e.type === 'agent.query') {
        delete (e.payload as Record<string, unknown>).failed;
        delete (e.payload as Record<string, unknown>).denied;
      }
    }
    const result = assertAdaptiveness(run);
    expect(result.verdict).toBe('pass');
  });
});
