import { handoffWarningDisplay, panelDisplay, responderDisplay } from './onCallDisplay';
import type { OnCallHandoffWarning, OnCallScheduleResolution } from '../../api/oncall';

describe('responderDisplay', () => {
  it('computes initials from a display name (feature 024: never a raw id)', () => {
    expect(responderDisplay('Dana Ops')).toEqual({ displayName: 'Dana Ops', initials: 'DO' });
  });
});

describe('panelDisplay', () => {
  it('resolved: maps current + next shifts with responder display', () => {
    const resolution: OnCallScheduleResolution = {
      outcome: 'resolved',
      current: { responders: [{ responderId: 'r1', displayName: 'Dana Ops', role: 'primary' }], startsAt: 't0', endsAt: 't1' },
      next: { responders: [{ responderId: 'r2', displayName: 'Ravi On', role: 'primary' }], startsAt: 't1', endsAt: 't2' },
    };
    const d = panelDisplay(resolution)!;
    expect(d.outcome).toBe('resolved');
    expect(d.current?.responders[0]).toEqual({ displayName: 'Dana Ops', initials: 'DO' });
    expect(d.next?.responders[0]).toEqual({ displayName: 'Ravi On', initials: 'RO' });
  });

  it('no-coverage: current/next both null, outcome preserved', () => {
    const resolution: OnCallScheduleResolution = { outcome: 'no-coverage', current: null, next: null };
    const d = panelDisplay(resolution)!;
    expect(d.outcome).toBe('no-coverage');
    expect(d.current).toBeNull();
    expect(d.next).toBeNull();
  });

  it('lookup-failed: current/next null regardless of payload (honesty guard)', () => {
    const resolution: OnCallScheduleResolution = {
      outcome: 'lookup-failed',
      current: { responders: [{ responderId: 'r1', displayName: 'Stale', role: 'primary' }], startsAt: 't0', endsAt: 't1' },
      next: null,
      detail: 'boom',
    };
    const d = panelDisplay(resolution)!;
    expect(d.current).toBeNull();
    expect(d.next).toBeNull();
  });
});

describe('handoffWarningDisplay', () => {
  it('recomputes the minute count from a fixed handoffAt, never re-derives eligibility', () => {
    const warning: OnCallHandoffWarning = {
      outgoing: { responderId: 'r1', displayName: 'Dana Ops', role: 'primary' },
      incoming: { responderId: 'r2', displayName: 'Ravi On', role: 'primary' },
      handoffAt: '2026-08-19T16:00:00.000Z',
      minutesUntil: 999, // deliberately stale — the function must not just echo this
    };
    const nowMs = Date.parse('2026-08-19T15:45:00.000Z');
    const d = handoffWarningDisplay(warning, nowMs);
    expect(d.minutesUntil).toBe(15);
    expect(d.outgoing).toEqual({ displayName: 'Dana Ops', initials: 'DO' });
    expect(d.incoming).toEqual({ displayName: 'Ravi On', initials: 'RO' });
  });

  it('clamps to zero rather than a negative countdown once past the boundary', () => {
    const warning: OnCallHandoffWarning = {
      outgoing: { responderId: 'r1', displayName: 'Dana Ops', role: 'primary' },
      incoming: { responderId: 'r2', displayName: 'Ravi On', role: 'primary' },
      handoffAt: '2026-08-19T16:00:00.000Z',
      minutesUntil: 5,
    };
    const nowMs = Date.parse('2026-08-19T16:10:00.000Z');
    expect(handoffWarningDisplay(warning, nowMs).minutesUntil).toBe(0);
  });
});
