// credential-invalidation-end-to-end.spec.ts — feature 091 (GitHub issue #308,
// epic #307).
//
// Every other spec in this feature proves ONE hop of the chain in isolation:
// `PrismaConfigStore` calls the hub (prisma-config-store.spec.ts); the hub
// calls every registrant (credential-invalidation-hub.spec.ts);
// `PagerDutyWebhookSecrets`/`SlackWebhookSecrets` register and react
// (pagerduty-webhook.spec.ts, slack-secrets.spec.ts). None of them, alone,
// prove the FULL chain a real revocation walks: a real
// `PrismaConfigStore.remove()` call, through a real (not stubbed)
// `CredentialInvalidationHub`, reaching a real `PagerDutyWebhookSecrets`
// instance registered against that SAME hub — the operator's own explicit
// ask ("revoke a PagerDuty connection, confirm the signing-secret cache is
// invalidated within the same request, not just eventually"). This spec
// wires all three real classes together (no Docker/Testcontainers needed —
// the same `fakePrisma`/`fakeTx` mock shape `prisma-config-store.spec.ts`
// uses stands in for Postgres) to prove exactly that, end to end.
import { PrismaConfigStore } from './prisma-config-store';
import { PagerDutyWebhookSecrets } from '../triggers/pagerduty-secrets';
import { CredentialInvalidationHub } from './credential-invalidation-hub';
import type { StoredIntegrationWithSecrets } from '@landfall/integrations';

const TENANT = '11111111-1111-4111-8111-111111111111';
const WEBHOOK_SECRET = 'a-pagerduty-signing-secret';

type FakeRow = {
  tenantId: string;
  integrationId: string;
  connectionId: string;
  label: string | null;
  configured: boolean;
  nonSecrets: unknown;
  secretKeys: string[];
  secretRef: string | null;
  configuredAt: Date;
  lastHealthCheckAt: Date | null;
  lastHealthStatus: string | null;
};

function fakeTx() {
  const rows = new Map<string, FakeRow>();
  const k = (t: string, i: string, c: string) => `${t}|${i}|${c}`;
  return {
    $executeRaw: jest.fn(async () => 1),
    integrationConfig: {
      findUnique: jest.fn(async ({ where }: any) => {
        const { tenantId, integrationId, connectionId } = where.tenantId_integrationId_connectionId;
        return rows.get(k(tenantId, integrationId, connectionId)) ?? null;
      }),
      upsert: jest.fn(async ({ where, create }: any) => {
        const { tenantId, integrationId, connectionId } = where.tenantId_integrationId_connectionId;
        const row: FakeRow = { tenantId, integrationId, connectionId, ...create };
        rows.set(k(tenantId, integrationId, connectionId), row);
        return row;
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        rows.delete(k(where.tenantId, where.integrationId, where.connectionId));
        return { count: 1 };
      }),
      findMany: jest.fn(async ({ where }: { where: { tenantId: string } }) =>
        [...rows.values()].filter((row) => row.tenantId === where.tenantId),
      ),
    },
  };
}

function fakePrisma(tx: ReturnType<typeof fakeTx>) {
  return { $transaction: jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)) };
}

function entry(): StoredIntegrationWithSecrets {
  return {
    integrationId: 'pagerduty',
    connectionId: 'default',
    configured: true,
    nonSecrets: {},
    secretKeys: ['webhookSecret'],
    secrets: { webhookSecret: WEBHOOK_SECRET },
    configuredAt: '2026-09-11T00:00:00.000Z',
  };
}

describe('end-to-end: PrismaConfigStore.remove() -> real hub -> PagerDutyWebhookSecrets (feature 091)', () => {
  it('revoking a PagerDuty connection invalidates its signing-secret cache within the same call — no wait, no eventual consistency', async () => {
    const hub = new CredentialInvalidationHub();
    const tx = fakeTx();
    const secretsBackend = {
      put: jest.fn(async () => 'landfall/tenants/t1/integrations/pagerduty'),
      get: jest.fn(async () => ({ webhookSecret: WEBHOOK_SECRET })),
      delete: jest.fn(async () => undefined),
    };
    const configStore = new PrismaConfigStore(
      fakePrisma(tx) as never,
      secretsBackend as never,
      { integrationSecrets: { namePrefix: 'landfall' } } as never,
      hub,
    );
    const pdSecrets = new PagerDutyWebhookSecrets(configStore, hub);

    // Establish the connection (a real admin configuring PagerDuty).
    await configStore.save(TENANT, entry());

    // A real inbound-webhook-style read: caches the secret.
    await expect(pdSecrets.forTenant(TENANT)).resolves.toEqual([WEBHOOK_SECRET]);

    // THE REVOCATION. No explicit cache call anywhere in this test from here
    // on — everything below happens because PrismaConfigStore.remove() itself
    // calls the (real) hub.
    await configStore.remove(TENANT, 'pagerduty', 'default');

    // The very next read, immediately, with no clock advance and no manual
    // invalidate() call: the secret is gone, because the connection is gone.
    await expect(pdSecrets.forTenant(TENANT)).resolves.toEqual([]);
  });
});
