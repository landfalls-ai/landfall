// integrations.service.paging-write.spec.ts (195-paging-sync) — the write-
// enable flag: admin-only toggle semantics, PagerDuty's writeAsEmail→
// writeAsUserId resolution (M7), the single-connection refusal (S1), and —
// the whole point of M5 — that this flag is computed and consumed completely
// independently of `getEgressStatus`/`isRealEgress`.
//
// `resolveUserId`'s own HTTP mechanics are covered by
// `libs/integrations/test/pagerduty-adapter.write.spec.ts` (an injected fake
// pdjs client). Here it is stubbed at the class boundary
// (`jest.spyOn(PagerDutyIntegrationAdapter.prototype, ...)`), the same reason
// `integrations.service.spec.ts` uses the service's own real internal registry
// rather than re-plumbing every adapter's own client seam through this
// service's constructor, which has none for PagerDuty specifically.
import { BadRequestException } from '@nestjs/common';
import { AwsIntegrationAdapter, PagerDutyIntegrationAdapter } from '@landfall/integrations';
import { IntegrationsService } from './integrations.service';

function build() {
  const stored = new Map<string, Record<string, unknown>>();
  const key = (tenantId: string, id: string, connectionId: string) => `${tenantId}:${id}:${connectionId}`;
  const store = {
    list: async (tenantId: string) => [...stored.entries()].filter(([k]) => k.startsWith(`${tenantId}:`)).map(([, v]) => v),
    save: async (tenantId: string, row: Record<string, unknown>) => {
      stored.set(key(tenantId, row.integrationId as string, row.connectionId as string), { ...row, tenantId });
    },
    get: async (tenantId: string, id: string, connectionId: string) => stored.get(key(tenantId, id, connectionId)),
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
  return { service, store };
}

async function connectPagerDuty(store: ReturnType<typeof build>['store'], connectionId = 'default') {
  await store.save('tenant-1', { integrationId: 'pagerduty', connectionId, configured: true, nonSecrets: {}, secretKeys: ['apiToken'], secrets: { apiToken: 'tok' }, configuredAt: 't' });
}

describe('IntegrationsService — paging write-enable flag (195-paging-sync)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('default-off: an org with PagerDuty configured but never opted in reports writeEnabled:false', async () => {
    const { service, store } = build();
    await connectPagerDuty(store);
    await expect(service.getPagingWriteStatus('landfall')).resolves.toMatchObject({ pagerDuty: { configured: true, writeEnabled: false } });
  });

  it('(M5) writeEnabled is reachable and true EVEN THOUGH isRealEgress() is false (no chat provider configured at all)', async () => {
    const { service, store } = build();
    await connectPagerDuty(store);
    jest.spyOn(PagerDutyIntegrationAdapter.prototype, 'resolveUserId').mockResolvedValue({ id: 'PUSER1' });

    const status = await service.setPagingWriteEnabled('landfall', 'pagerduty', true, 'responder@acme.example');

    expect(status.pagerDuty.writeEnabled).toBe(true);
    await expect(service.isRealEgress('landfall')).resolves.toBe(false);
  });

  it('enabling PagerDuty writes requires writeAsEmail — 400 if missing', async () => {
    const { service, store } = build();
    await connectPagerDuty(store);
    await expect(service.setPagingWriteEnabled('landfall', 'pagerduty', true)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('(M7) resolves writeAsEmail to a real PagerDuty user id and stores it, never returned by getPagingWriteStatus', async () => {
    const { service, store } = build();
    await connectPagerDuty(store);
    jest.spyOn(PagerDutyIntegrationAdapter.prototype, 'resolveUserId').mockResolvedValue({ id: 'PUSER1' });

    const status = await service.setPagingWriteEnabled('landfall', 'pagerduty', true, 'responder@acme.example');

    expect(status.pagerDuty).toEqual({ configured: true, writeEnabled: true, writeAsEmail: 'responder@acme.example' });
    expect((status.pagerDuty as Record<string, unknown>).writeAsUserId).toBeUndefined();
    await expect(service.getPagerDutyWriteAsUserId('landfall')).resolves.toBe('PUSER1');
  });

  it('(M7) fails closed (400) when writeAsEmail matches no PagerDuty user', async () => {
    const { service, store } = build();
    await connectPagerDuty(store);
    jest.spyOn(PagerDutyIntegrationAdapter.prototype, 'resolveUserId').mockResolvedValue(undefined);

    await expect(service.setPagingWriteEnabled('landfall', 'pagerduty', true, 'nobody@acme.example')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.getPagerDutyWriteAsUserId('landfall')).resolves.toBeUndefined();
  });

  it('(S1) refuses to enable when the tenant has more than one PagerDuty connection', async () => {
    const { service, store } = build();
    await connectPagerDuty(store, 'default');
    await connectPagerDuty(store, 'second-account');
    jest.spyOn(PagerDutyIntegrationAdapter.prototype, 'resolveUserId').mockResolvedValue({ id: 'PUSER1' });

    await expect(service.setPagingWriteEnabled('landfall', 'pagerduty', true, 'x@acme.example')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('Opsgenie needs no writeAsEmail at all', async () => {
    const { service, store } = build();
    await store.save('tenant-1', { integrationId: 'opsgenie', connectionId: 'default', configured: true, nonSecrets: {}, secretKeys: ['apiKey'], secrets: { apiKey: 'k' }, configuredAt: 't' });

    const status = await service.setPagingWriteEnabled('landfall', 'opsgenie', true);

    expect(status.opsgenie).toEqual({ configured: true, writeEnabled: true });
  });

  it('(S8) disabling never touches anything but this one flag — no cascading side effect', async () => {
    const { service, store } = build();
    await connectPagerDuty(store);
    jest.spyOn(PagerDutyIntegrationAdapter.prototype, 'resolveUserId').mockResolvedValue({ id: 'PUSER1' });
    await service.setPagingWriteEnabled('landfall', 'pagerduty', true, 'responder@acme.example');

    const status = await service.setPagingWriteEnabled('landfall', 'pagerduty', false);

    expect(status.pagerDuty.writeEnabled).toBe(false);
    // PagerDuty itself stays configured/untouched.
    await expect(service.getEgressStatus('landfall')).resolves.toMatchObject({ pagerDutyConfigured: true });
  });
});
