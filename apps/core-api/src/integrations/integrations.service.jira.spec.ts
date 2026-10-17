// integrations.service.jira.spec.ts: specs/20261017-120818-jira-follow-ups (T006).
// Jira access: what the comms adapter and the sweep receive is a CLIENT, never
// a token (review finding 10); writes need the connection's own flag and the
// platform switch (review findings 14 and 20); a read needs neither (FR-007).
import { AwsIntegrationAdapter } from '@landfall/integrations';
import { IntegrationsService } from './integrations.service';

function build(opts: { platformValue?: string | null; platformThrows?: boolean } = {}) {
  const stored = new Map<string, Record<string, unknown>>();
  const store = {
    list: jest.fn(async () => [...stored.values()]),
    get: jest.fn(async (_t: string, id: string, connectionId: string) => stored.get(`${id}:${connectionId}`)),
    save: async (_t: string, row: Record<string, unknown>) => {
      stored.set(`${row.integrationId}:${row.connectionId}`, row);
    },
    remove: async () => undefined,
    recordHealth: async () => undefined,
  };
  const prisma = {
    $queryRaw: async () => [{ id: 'tenant-1' }],
    platformSetting: {
      findUnique: jest.fn(async () => {
        if (opts.platformThrows) throw new Error('no table');
        return opts.platformValue === undefined || opts.platformValue === null ? null : { key: 'jira_push_enabled', value: opts.platformValue };
      }),
    },
  };
  const service = new IntegrationsService(
    prisma as never,
    store as never,
    {} as never,
    { nodeEnv: 'test', integrations: { allowInsecureUrls: false } } as never,
    new AwsIntegrationAdapter() as never,
    { id: 'github', name: 'GitHub', capabilities: [], configSchema: { fields: [] } } as never,
    {} as never,
    { capture: () => undefined } as never,
  );
  const connectJira = (nonSecrets: Record<string, unknown> = {}) =>
    store.save('tenant-1', {
      integrationId: 'jira',
      connectionId: 'default',
      configured: true,
      nonSecrets: { siteUrl: 'https://acme.atlassian.net', email: 'ops@acme.test', projectKey: 'OPS', ...nonSecrets },
      secretKeys: ['apiToken'],
      secrets: { apiToken: 'tok-123' },
      configuredAt: 't',
    });
  return { service, connectJira, prisma };
}

describe('IntegrationsService Jira access', () => {
  it('lists Jira as a ticketing provider with its docs path', async () => {
    const { service } = build();
    const { providers } = (await service.listProviders('acme')) as unknown as { providers: Array<{ id: string; capabilities: string[]; docsPath?: string }> };
    expect(providers.find((p) => p.id === 'jira')).toMatchObject({ capabilities: ['ticketing'], docsPath: 'integrations/jira' });
  });

  it('not configured: no write access, no read access', async () => {
    const { service } = build();
    await expect(service.jiraWriteAccessFor('tenant-1')).resolves.toEqual({ ok: false, reason: 'not-configured' });
    await expect(service.jiraConnectionFor('tenant-1')).resolves.toEqual({ ok: false, reason: 'not-configured' });
    await expect(service.jiraStatus('tenant-1')).resolves.toEqual({ connected: false, writeEnabled: false });
  });

  it('connected with writes off: readable for status, not writable', async () => {
    const { service, connectJira } = build();
    await connectJira();
    await expect(service.jiraWriteAccessFor('tenant-1')).resolves.toEqual({ ok: false, reason: 'writes-disabled' });
    const read = await service.jiraConnectionFor('tenant-1');
    expect(read).toMatchObject({ ok: true, projectKey: 'OPS', siteUrl: 'https://acme.atlassian.net', writeEnabled: false });
    await expect(service.jiraStatus('tenant-1')).resolves.toEqual({ connected: true, writeEnabled: false, projectKey: 'OPS' });
    await expect(service.commsProviderReady('acme', 'jira')).resolves.toBe(false);
  });

  it('writes on: a client and the configured project and site, and never the token', async () => {
    const { service, connectJira } = build();
    await connectJira({ writeEnabled: true });
    const access = await service.jiraWriteAccessFor('tenant-1');
    expect(access).toMatchObject({ ok: true, projectKey: 'OPS', siteUrl: 'https://acme.atlassian.net' });
    expect(JSON.stringify(access)).not.toContain('tok-123');
    if (access.ok) expect(typeof access.client.createIssue).toBe('function');
    await expect(service.commsProviderReady('acme', 'jira')).resolves.toBe(true);
    await expect(service.jiraStatus('tenant-1')).resolves.toMatchObject({ connected: true, writeEnabled: true });
  });

  it("the platform switch set to 'false' stops every push (review finding 20)", async () => {
    const { service, connectJira } = build({ platformValue: 'false' });
    await connectJira({ writeEnabled: true });
    await expect(service.jiraWriteAccessFor('tenant-1')).resolves.toEqual({ ok: false, reason: 'push-disabled' });
    await expect(service.commsProviderReady('acme', 'jira')).resolves.toBe(false);
    await expect(service.jiraStatus('tenant-1')).resolves.toMatchObject({ writeEnabled: false });
    // A read is unaffected: status still flows back.
    await expect(service.jiraConnectionFor('tenant-1')).resolves.toMatchObject({ ok: true });
  });

  it('a missing row or a failed read of the switch leaves pushes to the org flag', async () => {
    for (const opts of [{ platformValue: null }, { platformValue: 'true' }, { platformThrows: true }]) {
      const { service, connectJira } = build(opts);
      await connectJira({ writeEnabled: 'true' });
      await expect(service.jiraWriteAccessFor('tenant-1')).resolves.toMatchObject({ ok: true });
    }
  });

  it('a stored site URL with a path reads as not configured', async () => {
    const { service, connectJira } = build();
    await connectJira({ siteUrl: 'https://acme.atlassian.net/evil', writeEnabled: true });
    await expect(service.jiraWriteAccessFor('tenant-1')).resolves.toEqual({ ok: false, reason: 'not-configured' });
  });
});
