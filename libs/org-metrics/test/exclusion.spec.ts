// exclusion.spec.ts — feature 047: metrics-only exclusion predicate.
import { isExcludedFromMetrics, isSyntheticIncident, SYNTHETIC_MARKER_EVENT_TYPES } from '../src';

describe('isExcludedFromMetrics (047)', () => {
  it('excludes an incident carrying demo.marked + synthetic: true', () => {
    expect(
      isExcludedFromMetrics([{ type: 'demo.marked', occurredAt: '2026-01-01T00:00:00.000Z', payload: { synthetic: true } }]),
    ).toBe(true);
  });

  it('excludes an incident carrying selfmon.marked + selfMonitoring: true', () => {
    expect(
      isExcludedFromMetrics([{ type: 'selfmon.marked', occurredAt: '2026-01-01T00:00:00.000Z', payload: { selfMonitoring: true } }]),
    ).toBe(true);
  });

  it('does NOT exclude demo.marked without synthetic: true', () => {
    expect(
      isExcludedFromMetrics([{ type: 'demo.marked', occurredAt: '2026-01-01T00:00:00.000Z', payload: {} }]),
    ).toBe(false);
  });

  it('does NOT exclude selfmon.marked without selfMonitoring: true', () => {
    expect(
      isExcludedFromMetrics([{ type: 'selfmon.marked', occurredAt: '2026-01-01T00:00:00.000Z', payload: {} }]),
    ).toBe(false);
  });

  it('does not exclude an ordinary timeline', () => {
    expect(
      isExcludedFromMetrics([
        { type: 'incident.opened', occurredAt: '2026-01-01T00:00:00.000Z', payload: { status: 'open' } },
        { type: 'status.changed', occurredAt: '2026-01-01T01:00:00.000Z', payload: { status: 'resolved' } },
      ]),
    ).toBe(false);
  });

  it('does not exclude an empty timeline', () => {
    expect(isExcludedFromMetrics([])).toBe(false);
  });
});

// specs/20261002-124029-practice-rooms: one predicate for "is a demo", shared by every reader.
describe('isSyntheticIncident', () => {
  const AT = '2026-10-02T00:00:00.000Z';

  it('accepts the marker of record, from either kind of demo', () => {
    expect(isSyntheticIncident([{ type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } }])).toBe(true);
    expect(isSyntheticIncident([{ type: 'demo.marked', payload: { synthetic: true, practice: { runId: 'r-1' } } }])).toBe(true);
  });

  it('accepts the flag on the seq-0 alert, before (or without) the marker', () => {
    expect(isSyntheticIncident([{ type: 'incident.triggered', payload: { source: 'cloudwatch', synthetic: true } }])).toBe(true);
    expect(isExcludedFromMetrics([{ type: 'incident.triggered', occurredAt: AT, payload: { source: 'cloudwatch', synthetic: true } }])).toBe(true);
  });

  it('is false for a real alert, a marker that does not say synthetic, and any other event type', () => {
    expect(isSyntheticIncident([{ type: 'incident.triggered', payload: { source: 'cloudwatch' } }])).toBe(false);
    expect(isSyntheticIncident([{ type: 'demo.marked', payload: {} }])).toBe(false);
    expect(isSyntheticIncident([{ type: 'demo.marked', payload: { synthetic: 'true' } }])).toBe(false);
    expect(isSyntheticIncident([{ type: 'chat.message', payload: { synthetic: true } }])).toBe(false);
    expect(isSyntheticIncident([{ type: 'incident.triggered', payload: null }])).toBe(false);
    expect(isSyntheticIncident([])).toBe(false);
  });

  it('names exactly the two event types a reader has to load', () => {
    expect(SYNTHETIC_MARKER_EVENT_TYPES).toEqual(['demo.marked', 'incident.triggered']);
  });
});
