// metrics.spec.ts — feature 019b: pure MTTR/MTTA + aggregate folds over the timeline.
import { computeIncidentMetrics, computeOrgMetrics, type IncidentTimeline } from '../src';

const T = (h: number, m = 0) => `2026-07-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;

function incident(id: string, evs: Array<[string, string, Record<string, unknown>?]>): IncidentTimeline {
  return { incidentId: id, events: evs.map(([type, occurredAt, payload]) => ({ type, occurredAt, payload })) };
}

describe('computeIncidentMetrics (019b)', () => {
  it('computes TTA (opened→first non-open status) and TTR (opened→resolved)', () => {
    const m = computeIncidentMetrics(
      incident('i1', [
        ['incident.opened', T(10), { title: 'x', status: 'open', severity: 'sev1' }],
        ['status.changed', T(10, 15), { status: 'investigating' }],
        ['status.changed', T(11), { status: 'resolved' }],
      ]),
    );
    expect(m.openedAt).toBe(T(10));
    expect(m.acknowledgedAt).toBe(T(10, 15));
    expect(m.resolvedAt).toBe(T(11));
    expect(m.timeToAcknowledgeMs).toBe(15 * 60_000);
    expect(m.timeToResolveMs).toBe(60 * 60_000);
    expect(m.open).toBe(false);
    expect(m.severity).toBe('sev1');
    expect(m.status).toBe('resolved');
  });

  it('an archived incident is not open, and archiving is not a resolution (20260904-090804, FR-013)', () => {
    const m = computeIncidentMetrics(
      incident('i-archived', [
        ['incident.opened', T(9), { status: 'open', severity: 'sev3' }],
        ['status.changed', T(9, 5), { status: 'archived', reason: 'duplicate-alert' }],
      ]),
    );
    expect(m.open).toBe(false);
    expect(m.status).toBe('archived');
    expect(m.resolvedAt).toBeNull();
    expect(m.timeToResolveMs).toBeNull();
  });

  it('open incident (never resolved) → open=true, TTR null, TTA set', () => {
    const m = computeIncidentMetrics(
      incident('i2', [
        ['incident.opened', T(9), { status: 'open', severity: 'sev2' }],
        ['status.changed', T(9, 30), { status: 'acknowledged' }],
      ]),
    );
    expect(m.open).toBe(true);
    expect(m.resolvedAt).toBeNull();
    expect(m.timeToResolveMs).toBeNull();
    expect(m.timeToAcknowledgeMs).toBe(30 * 60_000);
  });

  it('resolved immediately without an intermediate ack → TTA null, TTR set', () => {
    const m = computeIncidentMetrics(
      incident('i3', [
        ['incident.opened', T(8), { status: 'open' }],
        ['status.changed', T(8, 20), { status: 'resolved' }],
      ]),
    );
    expect(m.acknowledgedAt).toBeNull();
    expect(m.timeToAcknowledgeMs).toBeNull();
    expect(m.timeToResolveMs).toBe(20 * 60_000);
  });

  it('does not normalize status values — raw string passes through in status field', () => {
    const m = computeIncidentMetrics(
      incident('i4', [
        ['incident.opened', T(7), { status: 'OPEN' }],
        ['status.changed', T(7, 5), { status: 'Mitigating-Weird_Custom' }],
      ]),
    );
    expect(m.status).toBe('Mitigating-Weird_Custom');
    expect(m.open).toBe(true); // unknown status is not resolved-like
  });

  it('custom resolved-status classification is honored', () => {
    const m = computeIncidentMetrics(
      incident('i5', [
        ['incident.opened', T(6), { status: 'open' }],
        ['status.changed', T(6, 10), { status: 'wontfix' }],
      ]),
      { resolvedStatuses: ['wontfix'] },
    );
    expect(m.open).toBe(false);
    expect(m.timeToResolveMs).toBe(10 * 60_000);
  });

  it('ignores negative/out-of-order durations (returns null rather than a negative)', () => {
    const m = computeIncidentMetrics(
      incident('i6', [
        ['incident.opened', T(12), { status: 'open' }],
        ['status.changed', T(11), { status: 'resolved' }], // earlier than opened
      ]),
    );
    expect(m.timeToResolveMs).toBeNull();
  });

  // 20260826-org-metrics-clarity FR-002/FR-003/FR-004 (Story 2): the trigger
  // gateway path never appends `incident.opened` — a trigger-originated
  // incident's `status` must default to 'open' from `incident.triggered`
  // itself, not stay `null` until a `status.changed` arrives.
  it('a trigger-originated incident with no status.changed yet reads status "open", not null (FR-002)', () => {
    const m = computeIncidentMetrics(
      incident('i-trig', [
        ['incident.triggered', T(5), { source: 'pagerduty', title: 'CPU high' }],
        ['severity.proposed', T(5, 1), { severity: 'sev2' }],
      ]),
    );
    expect(m.status).toBe('open');
    expect(m.open).toBe(true);
    // Severity stays out of scope for this fix (Why now item 2 / R2): a
    // proposal is not a decision.
    expect(m.severity).toBeNull();
  });

  it('an already-resolved trigger-originated incident is unaffected (FR-003, Story 2 AC3)', () => {
    const m = computeIncidentMetrics(
      incident('i-trig-resolved', [
        ['incident.triggered', T(5), { source: 'datadog', title: 'Errors spiking' }],
        ['severity.proposed', T(5, 1), { severity: 'sev1' }],
        ['status.changed', T(5, 30), { status: 'resolved' }],
      ]),
    );
    expect(m.status).toBe('resolved');
    expect(m.open).toBe(false);
    expect(m.resolvedAt).toBe(T(5, 30));
    expect(m.timeToResolveMs).toBe(30 * 60_000);
  });

  it('incident.triggered never fills status once something else already set it (defensive guard)', () => {
    // Should not happen per the trigger gateway's own ordering (spec.md Edge
    // Cases), but the fold must not assume it: status ??= 'open' only fills
    // when nothing has already set status, mirroring incident-events.ts's
    // `state.status ?? 'open'` guard rather than incident.opened's own
    // unconditional assignment.
    const m = computeIncidentMetrics(
      incident('i-both', [
        ['status.changed', T(4), { status: 'investigating' }],
        ['incident.triggered', T(4, 1), { source: 'opsgenie', title: 'weird ordering' }],
      ]),
    );
    expect(m.status).toBe('investigating');
  });
});

describe('computeOrgMetrics (019b)', () => {
  const timelines: IncidentTimeline[] = [
    incident('a', [['incident.opened', T(10), { status: 'open', severity: 'sev1' }], ['status.changed', T(10, 10), { status: 'ack' }], ['status.changed', T(11), { status: 'resolved' }]]),
    incident('b', [['incident.opened', T(12), { status: 'open', severity: 'sev1' }], ['status.changed', T(12, 30), { status: 'ack' }], ['status.changed', T(13), { status: 'resolved' }]]),
    incident('c', [['incident.opened', T(14), { status: 'open', severity: 'sev3' }]]), // still open
  ];

  it('aggregates counts + MTTA/MTTR as means over qualifying incidents', () => {
    const org = computeOrgMetrics(timelines);
    expect(org.totalIncidents).toBe(3);
    expect(org.openIncidents).toBe(1);
    expect(org.resolvedIncidents).toBe(2);
    // MTTA = mean(10min, 30min) = 20min; MTTR = mean(60min, 60min) = 60min
    expect(org.mttaMs).toBe(20 * 60_000);
    expect(org.mttrMs).toBe(60 * 60_000);
    expect(org.bySeverity).toEqual({ sev1: 2, sev3: 1 });
    expect(org.byStatus.resolved).toBe(2);
    expect(org.byStatus.open).toBe(1);
  });

  it('empty org → zero counts and null means (no divide-by-zero)', () => {
    const org = computeOrgMetrics([]);
    expect(org).toMatchObject({ totalIncidents: 0, openIncidents: 0, resolvedIncidents: 0, mttaMs: null, mttrMs: null });
  });
});
