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
