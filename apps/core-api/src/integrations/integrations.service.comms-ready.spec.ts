// integrations.service.comms-ready.spec.ts (2026-09-28, comms copy): the
// Comms tab says "Goes to <channel> once you approve it" only when the adapter
// the send would pick can reach its provider for THIS tenant. `isRealEgress`
// is true once ANY chat provider is connected, which is not that question.
// `commsProviderReady` answers it per provider, without reading a secret.
import { AwsIntegrationAdapter } from '@landfall/integrations';
import { IntegrationsService } from './integrations.service';

function build() {
  const stored = new Map<string, Record<string, unknown>>();
  const key = (tenantId: string, id: string, connectionId: string) => `${tenantId}:${id}:${connectionId}`;
  const store = {
    list: jest.fn(async (tenantId: string) => [...stored.entries()].filter(([k]) => k.startsWith(`${tenantId}:`)).map(([, v]) => v)),
    save: async (tenantId: string, row: Record<string, unknown>) => {
      stored.set(key(tenantId, row.integrationId as string, row.connectionId as string), { ...row, tenantId });
    },
    // A secret read here would fail the test: readiness is polled by the page.
    get: jest.fn(async () => {
      throw new Error('commsProviderReady must not read secrets');
    }),
    remove: async () => undefined,
    recordHealth: async () => undefined,
  };
  const prisma = { $queryRaw: async () => [{ id: 'tenant-1' }] };
  const service = new IntegrationsService(
    prisma as never,
    store as never,
    {} as never,
    { nodeEnv: 'test' } as never,
    new AwsIntegrationAdapter() as never,
    { id: 'github', name: 'GitHub', capabilities: [], configSchema: { fields: [] } } as never,
    {} as never,
    { capture: () => undefined } as never,
  );
  const connect = (integrationId: string, connectionId = 'default', nonSecrets: Record<string, unknown> = {}) =>
    store.save('tenant-1', { integrationId, connectionId, configured: true, nonSecrets, secretKeys: ['token'], secrets: { token: 't' }, configuredAt: 't' });
  const marker = (integrationId: string, nonSecrets: Record<string, unknown>) =>
    store.save('tenant-1', { integrationId, connectionId: 'default', configured: true, nonSecrets, secretKeys: [], secrets: {}, configuredAt: 't' });
  const enableEgress = () => marker('oncall-egress', { realEgressEnabled: true });
  return { service, store, connect, marker, enableEgress };
}

describe('IntegrationsService.commsProviderReady', () => {
  it('an org with only Teams connected and egress on: Teams is ready, Slack is not', async () => {
    const { service, connect, enableEgress } = build();
    await connect('teams');
    await enableEgress();
    await expect(service.isRealEgress('acme')).resolves.toBe(true);
    await expect(service.commsProviderReady('acme', 'teams')).resolves.toBe(true);
    await expect(service.commsProviderReady('acme', 'slack')).resolves.toBe(false);
    await expect(service.commsProviderReady('acme', 'telegram')).resolves.toBe(false);
  });

  it('a connected chat provider is not ready until real egress is enabled', async () => {
    const { service, connect } = build();
    await connect('slack');
    await expect(service.commsProviderReady('acme', 'slack')).resolves.toBe(false);
  });

  it('two connections of one provider read not ready, as the send path refuses to guess between them', async () => {
    const { service, connect, enableEgress } = build();
    await connect('slack', 'default');
    await connect('slack', 'second-workspace');
    await enableEgress();
    await expect(service.commsProviderReady('acme', 'slack')).resolves.toBe(false);
  });

  it('Buzz is ready only once the relay has admitted its bot', async () => {
    const pending = build();
    await pending.connect('buzz');
    await pending.enableEgress();
    await expect(pending.service.commsProviderReady('acme', 'buzz')).resolves.toBe(false);

    const admitted = build();
    await admitted.connect('buzz', 'default', { membershipVerifiedAt: '2026-09-28T10:00:00.000Z' });
    await admitted.enableEgress();
    await expect(admitted.service.commsProviderReady('acme', 'buzz')).resolves.toBe(true);
  });

  it('PagerDuty and Opsgenie follow their own write flag, not chat egress', async () => {
    const { service, connect, marker, enableEgress } = build();
    await connect('pagerduty');
    await connect('opsgenie');
    await enableEgress();
    await expect(service.commsProviderReady('acme', 'pagerduty')).resolves.toBe(false);
    await expect(service.commsProviderReady('acme', 'opsgenie')).resolves.toBe(false);

    await marker('pagerduty-write', { writeEnabled: true });
    await expect(service.commsProviderReady('acme', 'pagerduty')).resolves.toBe(true);
    await expect(service.commsProviderReady('acme', 'opsgenie')).resolves.toBe(false);
  });

  it('a paging write flag with no connection is not ready', async () => {
    const { service, marker } = build();
    await marker('opsgenie-write', { writeEnabled: true });
    await expect(service.commsProviderReady('acme', 'opsgenie')).resolves.toBe(false);
  });

  it('ids that are not a connected provider read false', async () => {
    const { service, enableEgress } = build();
    await enableEgress();
    for (const id of ['simulation', 'mock-http', 'email', 'oncall-egress']) {
      await expect(service.commsProviderReady('acme', id)).resolves.toBe(false);
    }
  });

  it('never reads a secret', async () => {
    const { service, store, connect, enableEgress } = build();
    await connect('slack');
    await enableEgress();
    await service.commsProviderReady('acme', 'slack');
    expect(store.get).not.toHaveBeenCalled();
  });
});
