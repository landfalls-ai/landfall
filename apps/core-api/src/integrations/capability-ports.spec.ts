// capability-ports.spec.ts (pluggable-core US4, T100) — `IntegrationsService`'s
// per-tenant capability ports, in isolation (in-memory store, no provider I/O).
//
// The case the spec's edge case names is the one that matters most here: a
// tenant whose configured on-call provider is MISSING in this deployment gets a
// clear error naming it, and the process-level default is NOT used in its place.
import { BadRequestException } from '@nestjs/common';
import {
  InMemoryConfigStore,
  OnCallProviderUnavailableError,
  ProviderNotConfiguredError,
  type IntegrationAdapter,
} from '@landfall/integrations';
import type { AppConfigService } from '@landfall/config';
import type { PrismaService } from '@landfall/persistence';
import { IntegrationsService } from './integrations.service';
import { InMemoryOnCallProvider } from '../oncall/in-memory-oncall-provider';
import { resolveOnCallProvider, tenantOnCallProviderId } from '../oncall/resolve-oncall-provider';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  resolveTenantIdBySlug: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const persistence = require('@landfall/persistence');

const SLUG = 'acme';
const TENANT_ID = '11111111-1111-4111-8111-111111111111';

/** A registry adapter that DECLARES `oncall-read` but has no read operations —
 * the shape of "configured provider missing" this deployment can produce. */
function declaredOnlyOnCallAdapter(id: string): IntegrationAdapter {
  return {
    id,
    name: id,
    capabilities: ['oncall-read'],
    configSchema: { fields: [{ key: 'apiToken', label: 'token', type: 'secret', required: true }] },
    async verify() {
      return { ok: true, status: 'connected' };
    },
  };
}

function build(opts: { oncallProvider?: 'pagerduty' | 'memory'; extraAdapter?: IntegrationAdapter } = {}) {
  persistence.resolveTenantIdBySlug.mockResolvedValue(TENANT_ID);
  const store = new InMemoryConfigStore();
  const config = { nodeEnv: 'test', oncallProvider: opts.oncallProvider ?? 'pagerduty' } as unknown as AppConfigService;
  // The AWS/GitHub constructor slots only need something the registry can
  // `register` (an `id`); the extra adapter rides in the AWS slot.
  const stub = (id: string): IntegrationAdapter => ({ id, name: id, capabilities: [], configSchema: { fields: [] }, verify: async () => ({ ok: true, status: 'connected' }) });
  const svc = new IntegrationsService(
    {} as unknown as PrismaService,
    store,
    { send: jest.fn() } as never,
    config,
    (opts.extraAdapter ?? stub('aws')) as never,
    stub('github') as never,
    {} as never,
    { track: jest.fn() } as never,
  );
  return { svc, store };
}

async function configure(store: InMemoryConfigStore, integrationId: string, nonSecrets: Record<string, unknown>, secrets: Record<string, unknown>) {
  await store.save(TENANT_ID, {
    integrationId,
    connectionId: 'default',
    configured: true,
    nonSecrets,
    secretKeys: Object.keys(secrets),
    secrets,
    configuredAt: new Date().toISOString(),
  });
}

describe('resolveOnCallProvider (pure)', () => {
  const memory = new InMemoryOnCallProvider('test');

  it('a tenant override naming a provider that is not available fails loudly, and the default is not used', () => {
    const readOnCall = jest.spyOn(memory, 'readOnCall');
    expect(() =>
      resolveOnCallProvider({ tenantId: TENANT_ID, tenantProviderId: 'incident-io', processDefault: 'memory', providers: new Map([['memory', memory]]) }),
    ).toThrow(OnCallProviderUnavailableError);
    expect(() =>
      resolveOnCallProvider({ tenantId: TENANT_ID, tenantProviderId: 'incident-io', processDefault: 'memory', providers: new Map([['memory', memory]]) }),
    ).toThrow(/"incident-io"/);
    expect(readOnCall).not.toHaveBeenCalled();
  });

  it('no tenant choice falls through to the process default', () => {
    expect(resolveOnCallProvider({ tenantId: TENANT_ID, processDefault: 'memory', providers: new Map([['memory', memory]]) })).toBe(memory);
  });

  it('two configured on-call providers is refused rather than guessed', () => {
    const registry = { get: (id: string) => (id === 'a' || id === 'b' ? { capabilities: ['oncall-read' as const] } : undefined) };
    expect(() => tenantOnCallProviderId([{ integrationId: 'a', configured: true }, { integrationId: 'b', configured: true }], registry)).toThrow(/more than one/);
    expect(tenantOnCallProviderId([{ integrationId: 'a', configured: true }, { integrationId: 'b', configured: false }], registry)).toBe('a');
    expect(tenantOnCallProviderId([{ integrationId: 'slack', configured: true }], registry)).toBeUndefined();
  });
});

describe('IntegrationsService.onCallReadPort', () => {
  it('a tenant whose configured provider is missing in this deployment: clear error naming it, process default untouched', async () => {
    const { svc, store } = build({ oncallProvider: 'memory', extraAdapter: declaredOnlyOnCallAdapter('fake-oncall') });
    await configure(store, 'fake-oncall', {}, { apiToken: 't' });

    const err = await svc.onCallReadPort(SLUG).catch((e) => e);
    expect(err).toBeInstanceOf(OnCallProviderUnavailableError);
    expect(String(err.message)).toMatch(/"fake-oncall"/);
    expect(String(err.message)).toMatch(/not available/);
    // Not silently the process default: the in-memory provider was never chosen.
    expect(err.providerId).toBe('fake-oncall');
  });

  it('the tenant’s own configured provider wins over the process default', async () => {
    const { svc, store } = build({ oncallProvider: 'memory' });
    await configure(store, 'pagerduty', { escalationPolicyIds: 'P1, P2' }, { apiToken: 't' });

    const port = await svc.onCallReadPort(SLUG);
    expect(port.providerId).toBe('pagerduty');
    await expect(port.defaultEscalationPolicyIds()).resolves.toEqual(['P1', 'P2']);
  });

  it('no tenant choice → the process default (memory), which fails closed per tenant until seeded', async () => {
    const { svc } = build({ oncallProvider: 'memory' });
    const port = await svc.onCallReadPort(SLUG);
    expect(port.providerId).toBe('memory');
    await expect(port.readOnCall({ escalationPolicyIds: ['P1'] })).rejects.toThrow(/"memory" is not configured/);
    await expect(port.defaultEscalationPolicyIds()).resolves.toBeUndefined();
  });

  it('the process default binds the same provider the DI token exposes', () => {
    const { svc } = build({ oncallProvider: 'memory' });
    expect(svc.processDefaultOnCallProvider().name).toBe('memory');
  });
});

describe('IntegrationsService.chatPort', () => {
  it('a tenant without the provider → ProviderNotConfiguredError naming it (never another tenant’s creds)', async () => {
    const { svc } = build();
    await expect(svc.chatPort(SLUG, 'teams')).rejects.toThrow(ProviderNotConfiguredError);
    await expect(svc.chatPort(SLUG, 'teams')).rejects.toThrow(/"teams" is not configured/);
    await expect(svc.chatSendPortFor(TENANT_ID, 'teams')).resolves.toBeUndefined();
  });

  it('binds the tenant’s config and reports the provider’s capabilities', async () => {
    const { svc, store } = build();
    await configure(store, 'telegram', { chatId: '-100' }, { botToken: 'b' });
    const port = await svc.chatPort(SLUG, 'telegram');
    expect(port.providerId).toBe('telegram');
    expect(port.capabilities()).toEqual({ send: true, lookupUser: false, ensureChannel: false });
    await expect(port.lookupUser('x@example.com')).rejects.toThrow(/does not support user lookup/);
  });

  it('a non-chat provider is a bad request, not a port', async () => {
    const { svc } = build();
    await expect(svc.chatPort(SLUG, 'pagerduty')).rejects.toThrow(BadRequestException);
  });
});

describe('IntegrationsService.relayPort', () => {
  it('a tenant without Buzz → ProviderNotConfiguredError naming buzz', async () => {
    const { svc } = build();
    await expect(svc.relayPort(SLUG)).rejects.toThrow(/"buzz" is not configured/);
  });
});
