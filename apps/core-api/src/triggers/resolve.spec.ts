// resolve.spec.ts — specs/067-heartbeat-sweep (senior design review M1). Unit coverage for the
// new `heartbeat` arm in resolve.ts, including the regression this fix exists for: a
// heartbeat-silence trigger must NEVER fall through to the legacy `cloudwatch` default.
import { resolveTrigger } from './resolve';
import type { NormalizedTrigger } from './triggers.types';

function heartbeatTrigger(overrides: Partial<NormalizedTrigger> = {}): NormalizedTrigger {
  return {
    source: 'heartbeat',
    title: 'Heartbeat silent: nightly-backup',
    occurredAt: new Date().toISOString(),
    entityHints: ['hb-123'],
    severityHints: {},
    rawSummary: 'nightly-backup has not been pinged in 2h, past its configured 3600s interval + 300s grace',
    rawPayload: {},
    ...overrides,
  };
}

describe('resolveTrigger — heartbeat arm (M1)', () => {
  it('resolves the entity directly from entityHints[0], kind "heartbeat"', () => {
    const result = resolveTrigger(heartbeatTrigger());
    expect(result.entity).toEqual({ kind: 'heartbeat', id: 'hb-123' });
  });

  it('proposes sev3 by default (no per-heartbeat severity configuration exists)', () => {
    const result = resolveTrigger(heartbeatTrigger());
    expect(result.proposedSeverity).toBe('sev3');
  });

  it('NEVER falls through to the CloudWatch legacy default — severityBasis names heartbeat, not cloudwatch', () => {
    const result = resolveTrigger(heartbeatTrigger());
    expect(result.severityBasis.toLowerCase()).not.toContain('cloudwatch');
    expect(result.severityBasis.toLowerCase()).toContain('heartbeat');
  });

  it('falls back to an empty entity id when entityHints is empty, rather than throwing', () => {
    const result = resolveTrigger(heartbeatTrigger({ entityHints: [] }));
    expect(result.entity).toEqual({ kind: 'heartbeat', id: '' });
  });

  it('does not read resolveEntityFromHints-style ARN/tag parsing (ignores unrelated hints beyond index 0)', () => {
    const result = resolveTrigger(heartbeatTrigger({ entityHints: ['hb-123', 'arn:aws:something:else'] }));
    expect(result.entity).toEqual({ kind: 'heartbeat', id: 'hb-123' });
  });
});

// 20260921-112107 (resource identity on every widget, research R1 / FR-003):
// every arm records WHERE the entity came from, off the entity object.
describe('resolveTrigger — entityDerived (20260921-112107)', () => {
  function manualTrigger(overrides: Partial<NormalizedTrigger> = {}): NormalizedTrigger {
    return {
      source: 'manual',
      title: 'Checkout is slow',
      occurredAt: new Date().toISOString(),
      entityHints: [],
      severityHints: {},
      rawSummary: 'declared by hand',
      rawPayload: {},
      ...overrides,
    };
  }

  it('an unhinted trigger keeps the title placeholder entity but marks it derived from the title', () => {
    const r = resolveTrigger(manualTrigger());
    expect(r.entity).toEqual({ kind: 'unknown', id: 'Checkout is slow' });
    expect(r.entityDerived).toBe('title');
  });

  it('a hinted trigger marks its entity derived from a hint, and the kind is kept verbatim', () => {
    const r = resolveTrigger(manualTrigger({ entityHints: ['service:checkout-api'] }));
    expect(r.entity).toEqual({ kind: 'service', id: 'checkout-api' });
    expect(r.entityDerived).toBe('hint');
  });

  it('a registered provider trigger with no hint is derived from the title; with a hint, from the hint', () => {
    const base = manualTrigger({ source: 'datadog', title: 'core-api-db-cpu-high' });
    expect(resolveTrigger(base).entityDerived).toBe('title');
    expect(resolveTrigger({ ...base, entityHints: ['service:core-api'] }).entityDerived).toBe('hint');
  });

  it('the heartbeat and vendor-status arms are always hint-derived (the entity IS the match)', () => {
    expect(resolveTrigger(heartbeatTrigger()).entityDerived).toBe('hint');
    expect(
      resolveTrigger(manualTrigger({ source: 'vendor-status', entityHints: ['elem-1'], severityHints: { priority: 'major' } })).entityDerived,
    ).toBe('hint');
  });

  it('does not put the derivation on the entity object itself', () => {
    const r = resolveTrigger(manualTrigger());
    expect(Object.keys(r.entity).sort()).toEqual(['id', 'kind']);
  });
});
