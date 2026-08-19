// sentry.spec.ts — feature 20260819-121117. Direct table test for
// sentrySeverity(), the pure function backing apps/core-api/src/triggers/
// resolve.ts's `sentry` severity arm — the single highest-risk item in this
// feature (an omitted arm silently mis-attributes provenance to CloudWatch).

import { sentrySeverity } from '../src';

describe('sentrySeverity', () => {
  it('fatal -> SEV-1', () => {
    const r = sentrySeverity('fatal');
    expect(r.severity).toBe('SEV-1');
    expect(r.basis).toBe('sentry level=fatal');
  });

  it('error -> SEV-2', () => {
    const r = sentrySeverity('error');
    expect(r.severity).toBe('SEV-2');
    expect(r.basis).toBe('sentry level=error');
  });

  it('warning -> SEV-3', () => {
    const r = sentrySeverity('warning');
    expect(r.severity).toBe('SEV-3');
    expect(r.basis).toBe('sentry level=warning');
  });

  it.each(['info', 'debug', 'sample', 'something-unrecognized'])('%s floors at SEV-3', (level) => {
    const r = sentrySeverity(level);
    expect(r.severity).toBe('SEV-3');
    expect(r.basis).toBe(`sentry level=${level}`);
  });

  it('absent level floors at SEV-3 with an honest basis', () => {
    const r = sentrySeverity(undefined);
    expect(r.severity).toBe('SEV-3');
    expect(r.basis).toBe('sentry level=unknown');
  });

  it('is case- and whitespace-insensitive', () => {
    expect(sentrySeverity('  FATAL  ').severity).toBe('SEV-1');
    expect(sentrySeverity('Error').severity).toBe('SEV-2');
  });

  it('never produces a cloudwatch-attributed basis', () => {
    for (const level of ['fatal', 'error', 'warning', 'info', undefined, 'garbage']) {
      expect(sentrySeverity(level).basis).not.toContain('cloudwatch');
      expect(sentrySeverity(level).basis).toMatch(/^sentry /);
    }
  });
});
