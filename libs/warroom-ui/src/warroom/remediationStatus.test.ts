import { deriveAppliedExternally, deriveRemediationStatus } from './remediationStatus';
import type { IncidentEvent } from '../api/incidents';

function ev(seq: number, type: string, payload: Record<string, unknown>): IncidentEvent {
  return { seq, type, payload, occurredAt: `2026-08-09T12:00:0${seq}Z`, actorType: 'system' } as IncidentEvent;
}

// 20260903-223324: the approve/execute stages are historical (never produced
// since suggest-only remediation); they must still fold for old timelines.
describe('deriveRemediationStatus (#1034; historical stages still fold)', () => {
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

describe('deriveAppliedExternally (feature 20260817-095429, FR-018)', () => {
  const ev = (seq: number, type: string, payload: Record<string, unknown>) =>
    ({ seq, type, payload, occurredAt: '2026-08-17T07:22:00Z' }) as unknown as IncidentEvent;
  it('keys by sourceSeq, names the member, keeps the first of repeats', () => {
    const m = deriveAppliedExternally([
      ev(1, 'edge.action.proposed', { description: 'raise threshold' }),
      ev(5, 'remediation.applied-externally', { sourceSeq: 1, note: 'pup monitors update', displayName: 'jhonny' }),
      ev(6, 'remediation.applied-externally', { sourceSeq: 1, displayName: 'someone else' }),
    ]);
    expect(m.get(1)).toMatchObject({ by: 'jhonny', note: 'pup monitors update', seq: 5 });
    expect(m.size).toBe(1);
  });
  it('carries what was done (2026-09-28), and leaves it absent on an older note-only record', () => {
    const m = deriveAppliedExternally([
      ev(1, 'edge.action.proposed', { description: 'raise threshold' }),
      ev(2, 'edge.action.proposed', { description: 'drain the pool' }),
      ev(5, 'remediation.applied-externally', { sourceSeq: 1, action: 'raised it with pup', note: 'OPS-12', displayName: 'Dana' }),
      ev(6, 'remediation.applied-externally', { sourceSeq: 2, note: 'by hand', displayName: 'Ravi' }),
    ]);
    expect(m.get(1)).toMatchObject({ by: 'Dana', action: 'raised it with pup', note: 'OPS-12', at: '2026-08-17T07:22:00Z' });
    expect(m.get(2)?.action).toBeUndefined();
    expect(m.get(2)?.note).toBe('by hand');
  });
  it('a record naming a remediationId also flips that remediation stage', () => {
    const s = deriveRemediationStatus([
      ev(1, 'remediation.proposed', { remediationId: 'r1', version: 'v1' }),
      ev(2, 'remediation.applied-externally', { sourceSeq: 1, remediationId: 'r1', version: 'v1' }),
    ]);
    expect(s.get('r1')).toEqual({ version: 'v1', stage: 'applied-externally' });
  });
});
