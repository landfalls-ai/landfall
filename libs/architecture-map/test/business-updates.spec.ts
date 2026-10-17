// specs/20261017-business-impact-v2 slice 6: the automatic update's text.
import { businessUpdateMessage, businessUpdateState } from '../src/business-updates';

const e = (over: Record<string, unknown> = {}) => ({ title: 'Checkout', label: 'observed' as const, established: true, level: 'full' as const, owner: 'Payments', impactWindow: null, recovery: null, ...over });

describe('businessUpdateState', () => {
  it('announces only established, observed entries', () => {
    expect(businessUpdateState(e())).toBe('full');
    expect(businessUpdateState(e({ level: null }))).toBe('affected');
    expect(businessUpdateState(e({ level: 'restored' }))).toBe('restored');
    expect(businessUpdateState(e({ established: false }))).toBeNull();
    expect(businessUpdateState(e({ label: 'at-risk' }))).toBeNull();
  });
});

describe('businessUpdateMessage', () => {
  it('says how bad, since when, the target and the owner, with the room link', () => {
    const m = businessUpdateMessage({
      incidentDisplayId: 'Acme 4',
      entry: e({ impactWindow: { startedAt: '2026-01-01T10:02:00.000Z', endedAt: null }, recovery: { targetAt: '2026-01-01T10:32:00.000Z', state: 'running' } }),
      roomUrl: 'https://app.example/o/acme/incidents/x',
    });
    expect(m).toBe('Acme 4: Checkout is down since 10:02 UTC. Recovery target: 10:32 UTC. Owner: Payments. Follow the incident: https://app.example/o/acme/incidents/x');
  });
  it('says plainly when the target has passed, and words each level', () => {
    expect(businessUpdateMessage({ incidentDisplayId: 'Acme 4', entry: e({ level: 'partial', owner: null, impactWindow: { startedAt: '2026-01-01T10:02:00Z', endedAt: null }, recovery: { targetAt: '2026-01-01T10:32:00Z', state: 'breached' } }) })).toBe(
      'Acme 4: Checkout is partly down since 10:02 UTC. It is past its recovery target (10:32 UTC).',
    );
    expect(businessUpdateMessage({ incidentDisplayId: 'Acme 4', entry: e({ level: 'degraded', owner: null }) })).toBe('Acme 4: Checkout is degraded.');
    expect(businessUpdateMessage({ incidentDisplayId: 'Acme 4', entry: e({ level: null, owner: null }) })).toBe('Acme 4: Checkout is affected.');
  });
  it('announces recovery with the window and the target outcome', () => {
    expect(businessUpdateMessage({ incidentDisplayId: 'Acme 4', entry: e({ level: 'restored', impactWindow: { startedAt: '2026-01-01T10:02:00Z', endedAt: '2026-01-01T10:47:00Z' }, recovery: { targetAt: '2026-01-01T10:32:00Z', state: 'breached' } }) })).toBe(
      'Acme 4: Checkout is working again. It was affected from 10:02 UTC to 10:47 UTC. It recovered after its target.',
    );
  });
  it('produces nothing for a working theory', () => {
    expect(businessUpdateMessage({ incidentDisplayId: 'Acme 4', entry: e({ established: false }) })).toBeNull();
    expect(businessUpdateMessage({ incidentDisplayId: 'Acme 4', entry: e({ label: 'at-risk', level: null }) })).toBeNull();
  });
});

describe('a target on another day', () => {
  it('names the date when the target is not on the start day', () => {
    expect(
      businessUpdateMessage({ incidentDisplayId: 'Acme 4', entry: e({ owner: null, impactWindow: { startedAt: '2026-10-17T15:15:00Z', endedAt: null }, recovery: { targetAt: '2026-10-18T15:15:00Z', state: 'running' } }) }),
    ).toBe('Acme 4: Checkout is down since 15:15 UTC. Recovery target: Oct 18 15:15 UTC.');
  });
});
