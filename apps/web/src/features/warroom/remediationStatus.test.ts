import { deriveRemediationStatus } from './remediationStatus';
import type { IncidentEvent } from '../../api';

function ev(seq: number, type: string, payload: Record<string, unknown>): IncidentEvent {
  return { seq, type, payload, occurredAt: `2026-08-09T12:00:0${seq}Z`, actorType: 'system' } as IncidentEvent;
}

describe('deriveRemediationStatus (#1034)', () => {
  it('is absent for a proposal nobody has approved yet', () => {
    const events = [ev(0, 'remediation.proposed', { remediationId: 'r1', version: 'v1' })];
    expect(deriveRemediationStatus(events).get('r1')).toBeUndefined();
  });

  it('is "approved" once approved, before execution', () => {
    const events = [
      ev(0, 'remediation.proposed', { remediationId: 'r1', version: 'v1' }),
      ev(1, 'remediation.approved', { remediationId: 'r1', version: 'v1', approvedBy: 'u1' }),
    ];
    expect(deriveRemediationStatus(events).get('r1')).toEqual({ version: 'v1', stage: 'approved' });
  });

  it('progresses through executing to executed', () => {
    const events = [
      ev(0, 'remediation.proposed', { remediationId: 'r1', version: 'v1' }),
      ev(1, 'remediation.approved', { remediationId: 'r1', version: 'v1' }),
      ev(2, 'remediation.executing', { remediationId: 'r1', version: 'v1' }),
      ev(3, 'remediation.executed', { remediationId: 'r1', version: 'v1', output: 'ok' }),
    ];
    expect(deriveRemediationStatus(events).get('r1')).toEqual({ version: 'v1', stage: 'executed' });
  });

  it('reflects a failure', () => {
    const events = [
      ev(0, 'remediation.proposed', { remediationId: 'r1', version: 'v1' }),
      ev(1, 'remediation.approved', { remediationId: 'r1', version: 'v1' }),
      ev(2, 'remediation.failed', { remediationId: 'r1', version: 'v1', reason: 'no-adapter' }),
    ];
    expect(deriveRemediationStatus(events).get('r1')).toEqual({ version: 'v1', stage: 'failed' });
  });

  it('a re-proposal (new version, same remediationId) is tracked independently by its own version', () => {
    const events = [
      ev(0, 'remediation.proposed', { remediationId: 'r1', version: 'v1' }),
      ev(1, 'remediation.approved', { remediationId: 'r1', version: 'v1' }),
      ev(2, 'remediation.executed', { remediationId: 'r1', version: 'v1' }),
      // Superseded by a fresh proposal — no approval yet for v2.
      ev(3, 'remediation.proposed', { remediationId: 'r1', version: 'v2' }),
    ];
    // The map holds the latest lifecycle event seen (v1/executed) — the caller
    // (messageRenderers) is responsible for comparing .version against the
    // SPECIFIC proposal bubble's own version before trusting this as "mine".
    const status = deriveRemediationStatus(events).get('r1');
    expect(status?.version).toBe('v1');
    expect(status?.stage).toBe('executed');
  });

  it('tracks two different remediations independently', () => {
    const events = [
      ev(0, 'remediation.approved', { remediationId: 'rem-fast', version: 'va' }),
      ev(1, 'remediation.executed', { remediationId: 'rem-mit', version: 'vb' }),
    ];
    const status = deriveRemediationStatus(events);
    expect(status.get('rem-fast')).toEqual({ version: 'va', stage: 'approved' });
    expect(status.get('rem-mit')).toEqual({ version: 'vb', stage: 'executed' });
  });
});
