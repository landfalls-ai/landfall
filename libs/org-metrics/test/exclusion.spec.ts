// exclusion.spec.ts — feature 047: metrics-only exclusion predicate.
import { isExcludedFromMetrics } from '../src';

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
