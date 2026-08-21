// alertmanager.spec.ts — 20260824-otel-collector (T036, US3). Direct table test for
// alertmanagerSeverity(), the pure function backing apps/core-api/src/triggers/resolve.ts's
// `alertmanager` severity arm — the single highest-risk item in this feature (an omitted arm
// silently mis-attributes provenance to CloudWatch, per research.md R5).

import { alertmanagerSeverity } from '../src';

describe('alertmanagerSeverity', () => {
  it('critical -> SEV-1', () => {
    const r = alertmanagerSeverity('critical');
    expect(r.severity).toBe('SEV-1');
    expect(r.basis).toBe('alertmanager severity=critical');
  });

  it('page -> SEV-2', () => {
    const r = alertmanagerSeverity('page');
    expect(r.severity).toBe('SEV-2');
    expect(r.basis).toBe('alertmanager severity=page');
  });

  it('warning -> SEV-3', () => {
    const r = alertmanagerSeverity('warning');
    expect(r.severity).toBe('SEV-3');
    expect(r.basis).toBe('alertmanager severity=warning');
  });

  it.each(['info', 'something-unrecognized'])('%s floors at SEV-3', (severity) => {
    const r = alertmanagerSeverity(severity);
    expect(r.severity).toBe('SEV-3');
    expect(r.basis).toBe(`alertmanager severity=${severity}`);
  });

  it('absent severity floors at SEV-3 with an honest basis', () => {
    const r = alertmanagerSeverity(undefined);
    expect(r.severity).toBe('SEV-3');
    expect(r.basis).toBe('alertmanager severity=unknown');
  });

  it('is case- and whitespace-insensitive', () => {
    expect(alertmanagerSeverity('  CRITICAL  ').severity).toBe('SEV-1');
    expect(alertmanagerSeverity('Page').severity).toBe('SEV-2');
  });

  it('never produces a cloudwatch-attributed basis', () => {
    for (const severity of ['critical', 'page', 'warning', 'info', undefined, 'garbage']) {
      expect(alertmanagerSeverity(severity).basis).not.toContain('cloudwatch');
      expect(alertmanagerSeverity(severity).basis).toMatch(/^alertmanager /);
    }
  });
});
