// oncall-provider.conformance.spec.ts (pluggable-core US4, T100) — the
// `OnCallProvider` conformance battery run against the in-memory provider
// (FR-006: every port ships an in-memory implementation that passes its suite
// and refuses to start in production).
import { runOnCallProviderConformance } from '@landfall/integrations/conformance';
import { NotProductionError } from '@landfall/config';
import { InMemoryOnCallProvider } from './in-memory-oncall-provider';

const CONFIGURED = '11111111-1111-4111-8111-111111111111';
const UNCONFIGURED = '22222222-2222-4222-8222-222222222222';

const report = runOnCallProviderConformance(
  'InMemoryOnCallProvider',
  () =>
    new InMemoryOnCallProvider('test').seed(CONFIGURED, {
      oncall: { P1: [{ id: 'u1', name: 'Dana', email: 'dana@example.com', role: 'primary', escalationPolicyRef: 'P1' }] },
      schedules: {
        S1: {
          outcome: 'resolved',
          current: { responders: [{ id: 'u1', name: 'Dana', role: 'primary', escalationPolicyRef: '' }], startsAt: '2026-09-07T08:00:00.000Z', endsAt: '2026-09-07T16:00:00.000Z' },
          next: { responders: [{ id: 'u2', name: 'Ravi', role: 'primary', escalationPolicyRef: '' }], startsAt: '2026-09-07T16:00:00.000Z', endsAt: '2026-09-08T00:00:00.000Z' },
        },
      },
      policies: {
        // A gap (an empty level) between two real ones: the provider must renumber 1..N.
        P1: [
          { level: 1, responders: [{ id: 'u1', name: 'Dana', role: 'other', escalationPolicyRef: 'P1' }], scheduleIds: ['S1'] },
          { level: 2, responders: [] },
          { level: 3, responders: [{ id: 'u3', name: 'Lee', role: 'other', escalationPolicyRef: 'P1' }] },
        ],
      },
      defaultEscalationPolicyIds: ['P1'],
    }),
  { configuredTenantId: CONFIGURED, unconfiguredTenantId: UNCONFIGURED, escalationPolicyIds: ['P1'], scheduleIds: ['S1'] },
);

describe('InMemoryOnCallProvider beyond the battery', () => {
  it('declares every capability, so the battery skipped nothing', () => {
    expect(report.skipped).toEqual([]);
  });

  it('refuses to construct in production (FR-006)', () => {
    expect(() => new InMemoryOnCallProvider('production')).toThrow(NotProductionError);
  });

  it('records the draft page() was handed and returns it unchanged — it never sends', async () => {
    const p = new InMemoryOnCallProvider('test').seed(CONFIGURED, {});
    const draft = { kind: 'page' as const, channel: 'U1', body: 'b', responderId: 'r', idempotencyKey: 'k', dashboardUrl: 'https://x', onboardingSnippet: 's' };
    await expect(p.page(draft, { tenantId: CONFIGURED })).resolves.toEqual(draft);
    expect(p.pages).toEqual([{ tenantId: CONFIGURED, draft }]);
  });

  // Epic #640 (classification-aware routing), senior design review M2 —
  // NOT part of the generic conformance battery (not every provider need
  // support category routing meaningfully), custom coverage here instead.
  describe('categoryEscalationPolicyId', () => {
    it('is undefined for an unseeded tenant', async () => {
      const p = new InMemoryOnCallProvider('test');
      await expect(p.categoryEscalationPolicyId('security', { tenantId: UNCONFIGURED })).resolves.toBeUndefined();
    });

    it('is undefined when the seeded tenant has no entry for the category', async () => {
      const p = new InMemoryOnCallProvider('test').seed(CONFIGURED, { categoryEscalationPolicies: { billing: 'P2' } });
      await expect(p.categoryEscalationPolicyId('security', { tenantId: CONFIGURED })).resolves.toBeUndefined();
    });

    it('resolves the mapped policy id for a configured category', async () => {
      const p = new InMemoryOnCallProvider('test').seed(CONFIGURED, { categoryEscalationPolicies: { security: 'P1', billing: 'P2' } });
      await expect(p.categoryEscalationPolicyId('security', { tenantId: CONFIGURED })).resolves.toBe('P1');
      await expect(p.categoryEscalationPolicyId('billing', { tenantId: CONFIGURED })).resolves.toBe('P2');
    });
  });
});
