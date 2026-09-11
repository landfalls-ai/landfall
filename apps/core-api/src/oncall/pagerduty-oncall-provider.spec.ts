// pagerduty-oncall-provider.spec.ts (epic #640, senior design review M2,
// research.md R0) — `PagerDutyOnCallProvider.categoryEscalationPolicyId`, the
// actual, legal route to the tenant's `categoryEscalationPolicies` config
// (`IntegrationsService.configWithSecrets` is private). Constructed directly
// with a fake `OnCallCapableAdapter` (unused by this method) and a fake
// config resolver, matching this file's own header comment on how the class
// is meant to be tested in isolation.
import { PagerDutyOnCallProvider, type OnCallConfigResolver } from './pagerduty-oncall-provider';
import type { OnCallCapableAdapter } from '@landfall/integrations';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';

const unusedAdapter = {} as OnCallCapableAdapter;

function makeProvider(resolveConfig: OnCallConfigResolver) {
  return new PagerDutyOnCallProvider(unusedAdapter, resolveConfig);
}

describe('PagerDutyOnCallProvider.categoryEscalationPolicyId (epic #640, senior design review M2)', () => {
  it('is undefined when PagerDuty is not configured for the tenant', async () => {
    const provider = makeProvider(async () => undefined);
    await expect(provider.categoryEscalationPolicyId('security', { tenantId: TENANT_ID })).resolves.toBeUndefined();
  });

  it('is undefined when the connected config has no entry for the category', async () => {
    const provider = makeProvider(async () => ({ apiToken: 't', categoryEscalationPolicies: 'billing=P2' }));
    await expect(provider.categoryEscalationPolicyId('security', { tenantId: TENANT_ID })).resolves.toBeUndefined();
  });

  it('resolves the mapped policy id for a configured category', async () => {
    const provider = makeProvider(async () => ({ apiToken: 't', categoryEscalationPolicies: 'security=PABC123,billing=PXYZ789' }));
    await expect(provider.categoryEscalationPolicyId('security', { tenantId: TENANT_ID })).resolves.toBe('PABC123');
    await expect(provider.categoryEscalationPolicyId('billing', { tenantId: TENANT_ID })).resolves.toBe('PXYZ789');
  });

  it('is undefined when categoryEscalationPolicies is absent entirely', async () => {
    const provider = makeProvider(async () => ({ apiToken: 't' }));
    await expect(provider.categoryEscalationPolicyId('security', { tenantId: TENANT_ID })).resolves.toBeUndefined();
  });

  it('resolves per-tenant config, never leaking one tenant\'s mapping to another (FR-015/FR-018)', async () => {
    const provider = makeProvider(async (tenantId) =>
      tenantId === TENANT_ID ? { apiToken: 't', categoryEscalationPolicies: 'security=PMINE' } : { apiToken: 't', categoryEscalationPolicies: 'security=PTHEIRS' },
    );
    await expect(provider.categoryEscalationPolicyId('security', { tenantId: TENANT_ID })).resolves.toBe('PMINE');
    await expect(provider.categoryEscalationPolicyId('security', { tenantId: 'other-tenant' })).resolves.toBe('PTHEIRS');
  });
});
