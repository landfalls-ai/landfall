// The incident clock stops when the incident does: `incidentEndedAt` finds the
// moment the LAST `status.changed` put the incident in an ended state (matching
// the server fold, where the last status.changed wins), and `null` otherwise —
// including after a re-open, so the counter resumes.
import { incidentEndedAt, isEndedStatus } from './incidentEnd';
import type { IncidentEvent } from '../api/incidents';

const ev = (type: string, payload: Record<string, unknown>, occurredAt: string): IncidentEvent => ({
  type,
  payload,
  occurredAt,
});

describe('isEndedStatus', () => {
  it('treats resolved-like statuses AND archived as ended, case-insensitively', () => {
    for (const s of ['resolved', 'Resolved', 'closed', 'mitigated', 'recovered', 'done', 'archived']) {
      expect(isEndedStatus(s)).toBe(true);
    }
  });

  it('leaves live statuses (and no status at all) running', () => {
    for (const s of ['open', 'investigating', 'mitigating', null, undefined, '']) {
      expect(isEndedStatus(s)).toBe(false);
    }
  });
});

describe('incidentEndedAt', () => {
  const opened = ev('incident.opened', {}, '2026-08-10T10:00:00Z');

  it('is null while nothing ended the incident', () => {
    expect(incidentEndedAt([])).toBeNull();
    expect(incidentEndedAt([opened])).toBeNull();
    expect(incidentEndedAt([opened, ev('status.changed', { status: 'investigating' }, '2026-08-10T10:05:00Z')])).toBeNull();
  });

  it('returns the occurredAt of the status.changed that ended it', () => {
    const events = [
      opened,
      ev('status.changed', { status: 'investigating' }, '2026-08-10T10:05:00Z'),
      ev('status.changed', { status: 'resolved' }, '2026-08-10T11:00:00Z'),
    ];
    expect(incidentEndedAt(events)).toBe('2026-08-10T11:00:00Z');
  });

  it('an archived guided-demo incident stops counting too', () => {
    const events = [opened, ev('status.changed', { status: 'archived' }, '2026-08-10T12:00:00Z')];
    expect(incidentEndedAt(events)).toBe('2026-08-10T12:00:00Z');
  });

  it('a re-open after resolution resumes the clock (last status wins)', () => {
    const events = [
      opened,
      ev('status.changed', { status: 'resolved' }, '2026-08-10T11:00:00Z'),
      ev('status.changed', { status: 'investigating' }, '2026-08-10T11:30:00Z'),
    ];
    expect(incidentEndedAt(events)).toBeNull();
  });

  it('ignores later non-status events after the ending one', () => {
    const events = [
      opened,
      ev('status.changed', { status: 'resolved' }, '2026-08-10T11:00:00Z'),
      ev('chat.message', { text: 'nice work' }, '2026-08-10T11:10:00Z'),
    ];
    expect(incidentEndedAt(events)).toBe('2026-08-10T11:00:00Z');
  });

  it('a malformed status payload reads as not-ended, never a crash', () => {
    const events = [opened, ev('status.changed', { status: 42 }, '2026-08-10T11:00:00Z')];
    expect(incidentEndedAt(events)).toBeNull();
  });
});
