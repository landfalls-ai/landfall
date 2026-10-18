// alertRecovery: the recovered-alert line the state pill's popover shows, derived by the
// same function as the canvas notice (specs/20261018-ui-overhaul, R5).
import type { IncidentEvent } from '../api/incidents';
import { alertRecovery, alertRecoveryText } from './alertRecovery';

const ev = (seq: number, type: string, payload: Record<string, unknown> = {}): IncidentEvent => ({
  seq,
  type,
  payload,
  occurredAt: `2026-10-18T10:0${seq}:00Z`,
});

describe('alertRecovery', () => {
  it('is null for a room with no follow-up at all', () => {
    expect(alertRecovery([ev(0, 'incident.opened'), ev(1, 'chat.message')])).toBeNull();
    expect(alertRecovery([])).toBeNull();
  });

  it('reads the provider and the time from the recovery', () => {
    const r = alertRecovery([ev(0, 'incident.opened'), ev(1, 'trigger.recovered', { source: 'datadog' })]);
    expect(r).toEqual({ at: '2026-10-18T10:01:00Z', by: 'Datadog' });
    expect(alertRecoveryText(r!)).toContain('Datadog reports the alert recovered');
    expect(alertRecoveryText(r!)).toContain('The room is still open.');
  });

  it('the latest follow-up decides: an alert that fires again is not recovered', () => {
    expect(alertRecovery([ev(1, 'trigger.recovered', { source: 'datadog' }), ev(2, 'trigger.repeated')])).toBeNull();
    expect(alertRecovery([ev(1, 'trigger.repeated'), ev(2, 'trigger.recovered', { source: 'pagerduty' })])?.by).toBe('PagerDuty');
  });
});
