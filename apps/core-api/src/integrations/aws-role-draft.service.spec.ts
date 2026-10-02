// aws-role-draft.service.spec.ts — 604-aws-iam-onboarding (Story 1 / issue #605,
// T006). The M1 regression test: the draft's reserved-id row must NEVER be
// removed via ConfigStore.remove()/SecretsBackend.delete() — not on abandon
// (DELETE), not on successful promotion — across two different tenants sharing
// one fake ConfigStore. See research.md R1's "Revision: never delete the
// draft's secret" for the incident this guards against.
import { InMemoryConfigStore } from '@landfall/integrations';
import type { ConfigStore, StoredIntegrationWithSecrets } from '@landfall/integrations';
import { AwsRoleDraftService } from './aws-role-draft.service';
import { AWS_ROLE_DRAFT_CONNECTION_ID } from './secrets-backend.port';

/** A `ConfigStore` wrapper over the real `InMemoryConfigStore` whose `remove()`
 * FAILS the test the moment it is ever called for the reserved draft id — the
 * exact call that, against the REAL `PrismaConfigStore`/`AwsSecretsManagerBackend`,
 * would issue an AWS `DeleteSecretCommand` and poison the wizard for ~30 days. */
function assertingStore(): { store: ConfigStore; removeCalls: Array<{ tenantId: string; integrationId: string; connectionId: string }> } {
  const inner = new InMemoryConfigStore();
  const removeCalls: Array<{ tenantId: string; integrationId: string; connectionId: string }> = [];
  const store: ConfigStore = {
    save: (tenantId, entry) => inner.save(tenantId, entry),
    get: (tenantId, integrationId, connectionId) => inner.get(tenantId, integrationId, connectionId),
    list: (tenantId) => inner.list(tenantId),
    listScoped: (tenantId, incidentId) => inner.listScoped(tenantId, incidentId),
    remove: (tenantId, integrationId, connectionId) => {
      removeCalls.push({ tenantId, integrationId, connectionId });
      if (integrationId === 'aws' && connectionId === AWS_ROLE_DRAFT_CONNECTION_ID) {
        throw new Error(
          'ConfigStore.remove() was called for the reserved AWS role-draft connection id — ' +
            'against the real backend this issues DeleteSecretCommand and reserves the secret ' +
            'name for ~30 days (research.md R1, senior design review M1)',
        );
      }
      return inner.remove(tenantId, integrationId, connectionId);
    },
    recordHealth: (tenantId, integrationId, connectionId, status, at) => inner.recordHealth(tenantId, integrationId, connectionId, status, at),
  };
  return { store, removeCalls };
}

/** Simulates a successful `configureForTenant()` promotion: a real connection
 * row is written at a REAL connection id (never the reserved draft id). */
async function promote(store: ConfigStore, tenantId: string, connectionId: string, externalId: string): Promise<void> {
  const entry: StoredIntegrationWithSecrets = {
    integrationId: 'aws',
    connectionId,
    configured: true,
    nonSecrets: { authMode: 'role', roleArn: 'arn:aws:iam::111122223333:role/landfall-readonly' },
    secretKeys: ['externalId'],
    secrets: { externalId },
    configuredAt: new Date().toISOString(),
  };
  await store.save(tenantId, entry);
}

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

describe('AwsRoleDraftService (M1 regression, T006)', () => {
  it('start() generates a fresh, unique external id and overwrites any existing draft (never appends a second row)', async () => {
    const { store } = assertingStore();
    const svc = new AwsRoleDraftService(store);

    const first = await svc.start(TENANT_A);
    const second = await svc.start(TENANT_A);

    expect(first.externalId).not.toEqual(second.externalId);
    expect(first.connectionId).toBe(AWS_ROLE_DRAFT_CONNECTION_ID);
    const rows = (await store.list(TENANT_A)).filter((c) => c.integrationId === 'aws');
    expect(rows).toHaveLength(1);
    expect(rows[0].configured).toBe(false);
  });

  it('get() returns undefined ("never started") before start() is ever called', async () => {
    const { store } = assertingStore();
    const svc = new AwsRoleDraftService(store);
    await expect(svc.get(TENANT_A)).resolves.toBeUndefined();
  });

  it('get() reads back exactly the value start() returned', async () => {
    const { store } = assertingStore();
    const svc = new AwsRoleDraftService(store);
    const started = await svc.start(TENANT_A);
    await expect(svc.get(TENANT_A)).resolves.toEqual(started);
  });

  it('(a) promotion: start -> promote (a real connection saved) -> the draft is OVERWRITTEN (fresh externalId), never removed, and delete() is never called', async () => {
    const { store, removeCalls } = assertingStore();
    const svc = new AwsRoleDraftService(store);

    const draft = await svc.start(TENANT_A);
    await promote(store, TENANT_A, 'default', draft.externalId);
    // The completion route calls start() again on success (M1 fix) to overwrite
    // the draft with a fresh, unseen external id.
    const afterPromote = await svc.start(TENANT_A);

    expect(afterPromote.externalId).not.toEqual(draft.externalId);
    expect(removeCalls).toHaveLength(0);

    // The real connection AND the (overwritten) draft both exist, distinctly.
    const rows = await store.list(TENANT_A);
    const real = rows.find((c) => c.integrationId === 'aws' && c.connectionId === 'default');
    const pending = rows.find((c) => c.integrationId === 'aws' && c.connectionId === AWS_ROLE_DRAFT_CONNECTION_ID);
    expect(real?.configured).toBe(true);
    expect(pending?.configured).toBe(false);
  });

  it('(b) the full start -> promote sequence also succeeds for a SECOND, different tenant sharing the same store/service instances — no poisoned/reserved secret name', async () => {
    const { store, removeCalls } = assertingStore();
    const svc = new AwsRoleDraftService(store);

    // Tenant A completes the flow first.
    const draftA = await svc.start(TENANT_A);
    await promote(store, TENANT_A, 'default', draftA.externalId);
    await svc.start(TENANT_A);

    // Tenant B's OWN flow, against the SAME service/store instances, must not
    // be affected by tenant A's completed draft in any way.
    const draftB = await svc.start(TENANT_B);
    expect(draftB.externalId).not.toEqual(draftA.externalId);
    await expect(promote(store, TENANT_B, 'default', draftB.externalId)).resolves.toBeUndefined();
    await expect(svc.start(TENANT_B)).resolves.toMatchObject({ connectionId: AWS_ROLE_DRAFT_CONNECTION_ID });

    expect(removeCalls).toHaveLength(0);
  });

  it('DELETE-equivalent "start over": performs the identical overwrite, never store.remove()', async () => {
    const { store, removeCalls } = assertingStore();
    const svc = new AwsRoleDraftService(store);

    const first = await svc.start(TENANT_A);
    // The controller's DELETE /role-setup handler calls start() again — this
    // IS the "abandon" affordance (research.md R1's revised DELETE semantics).
    const afterAbandon = await svc.start(TENANT_A);

    expect(afterAbandon.externalId).not.toEqual(first.externalId);
    expect(removeCalls).toHaveLength(0);
  });

  it('a defensive refusal (never store.remove()) if the reserved id is ever found configured:true (M3 depth-in-defense)', async () => {
    const { store, removeCalls } = assertingStore();
    // Simulate the M3 guard somehow having been bypassed.
    await store.save(TENANT_A, {
      integrationId: 'aws',
      connectionId: AWS_ROLE_DRAFT_CONNECTION_ID,
      configured: true,
      nonSecrets: {},
      secretKeys: [],
      secrets: {},
      configuredAt: new Date().toISOString(),
    });
    const svc = new AwsRoleDraftService(store);

    await expect(svc.start(TENANT_A)).rejects.toThrow(/invariant violated/);
    expect(removeCalls).toHaveLength(0);
  });

  it('refuses to start when AWS is not installed for the tenant (research.md R13)', async () => {
    const { store } = assertingStore();
    const installs = { isInstalled: jest.fn().mockResolvedValue(false) } as unknown as import('../marketplace/source-install.service').SourceInstallService;
    const svc = new AwsRoleDraftService(store, installs);

    await expect(svc.start(TENANT_A)).rejects.toThrow(/not installed/);
    expect(installs.isInstalled).toHaveBeenCalledWith(TENANT_A, 'aws');
  });
});
