// plain-http-private-opt-in.spec.ts — the per-connection `allowPlainHttpPrivate`
// opt-in reaches the READ-time guard. Production's self-monitoring Prometheus/Loki/
// Grafana are plain http on a private address; without the opt-in every query is
// refused "only https is permitted for provider URLs". With it, the guarded fetch
// for THAT connection allows http, but only to private/unique-local addresses.
//
// Every resolver here runs as `nodeEnv: 'production'`, so the dev/CI loopback
// carve-out (`allowInsecureHttp`) is off, exactly as on the live box.
import { AwsIntegrationAdapter, InMemoryConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import { startReferenceServer, type ReferenceServer } from '@landfall/signals';
import type { GuardedFetchOptions } from '@landfall/net-policy';
import { TenantCredentialResolver } from './tenant-credential-resolver';

const recorded: GuardedFetchOptions[] = [];
jest.mock('@landfall/net-policy', () => {
  const actual = jest.requireActual('@landfall/net-policy');
  return {
    ...actual,
    guardedFetch: (options: GuardedFetchOptions) => {
      recorded.push(options);
      return actual.guardedFetch(options);
    },
  };
});

const TENANT = '77777777-7777-4777-8777-777777777777';

function row(integrationId: string, nonSecrets: Record<string, unknown>, secrets: Record<string, string> = {}): StoredIntegrationWithSecrets {
  return {
    integrationId,
    connectionId: 'default',
    configured: true,
    nonSecrets,
    secrets,
    secretKeys: Object.keys(secrets),
    configuredAt: new Date().toISOString(),
  };
}

const production = (store: InMemoryConfigStore) =>
  new TenantCredentialResolver(store, new AwsIntegrationAdapter(), Date.now, undefined, 'production');

async function fetchImplFor(
  source: string,
  integrationId: string,
  nonSecrets: Record<string, unknown>,
  secrets: Record<string, string> = {},
): Promise<{ options: GuardedFetchOptions; fetchImpl: typeof fetch }> {
  const store = new InMemoryConfigStore();
  await store.save(TENANT, row(integrationId, nonSecrets, secrets));
  recorded.length = 0;
  const resolution = await production(store).resolve(TENANT, source);
  expect(resolution.status).toBe('ok');
  expect(recorded).toHaveLength(1);
  const { guardedFetch } = jest.requireActual('@landfall/net-policy');
  return { options: recorded[0]!, fetchImpl: guardedFetch(recorded[0]!) };
}

describe('TenantCredentialResolver — allowPlainHttpPrivate reaches the read-time guard', () => {
  it.each([
    ['prometheus', 'prometheus', { baseUrl: 'http://10.0.1.60:9090' }, {}],
    ['loki', 'loki', { baseUrl: 'http://10.0.1.60:3100' }, {}],
    ['grafana', 'grafana', { baseUrl: 'http://10.0.1.60:3000' }, { serviceAccountToken: 'glsa_x' }],
  ])('%s: off by default, on only when the connection opts in', async (source, integrationId, nonSecrets, secrets) => {
    const off = await fetchImplFor(source, integrationId, nonSecrets, secrets);
    expect(off.options.allowInsecureHttp).toBe(false);
    expect(off.options.allowPlainHttpToPrivate).toBe(false);
    expect(off.options.addressPolicy).toBe('allow-private');

    const on = await fetchImplFor(source, integrationId, { ...nonSecrets, allowPlainHttpPrivate: true }, secrets);
    expect(on.options.allowInsecureHttp).toBe(false);
    expect(on.options.allowPlainHttpToPrivate).toBe(true);

    const formString = await fetchImplFor(source, integrationId, { ...nonSecrets, allowPlainHttpPrivate: 'true' }, secrets);
    expect(formString.options.allowPlainHttpToPrivate).toBe(true);
  });

  it('without the opt-in, a plain-http private read is refused with a message naming the setting', async () => {
    const { fetchImpl } = await fetchImplFor('prometheus', 'prometheus', { baseUrl: 'http://10.0.1.60:9090' });
    await expect(fetchImpl('http://10.0.1.60:9090/api/v1/query?query=up')).rejects.toThrow(
      /only https is permitted for provider URLs.*an org admin can allow plain http to a private address on this connection/,
    );
  });

  it.each([
    ['http://8.8.8.8:9090/api/v1/query', /only to a private address/],
    ['http://100.64.0.1:9090/api/v1/query', /only to a private address/],
    ['http://127.0.0.1:9090/api/v1/query', /refused hostname/],
    ['http://169.254.169.254/latest/meta-data/', /refused hostname/],
  ])('with the opt-in, %s is still refused before any connection', async (url, message) => {
    const { fetchImpl } = await fetchImplFor('prometheus', 'prometheus', {
      baseUrl: 'http://10.0.1.60:9090',
      allowPlainHttpPrivate: true,
    });
    await expect(fetchImpl(url)).rejects.toThrow(message);
  });

  it('never applies to a strict-tier source, even if the key is present in its config', async () => {
    const { options } = await fetchImplFor('sentry', 'sentry', { orgSlug: 'acme', allowPlainHttpPrivate: true }, { authToken: 't' });
    expect(options.allowPlainHttpToPrivate).toBe(false);
    expect(options.addressPolicy).toBe('public-only');
  });
});

describe('TenantCredentialResolver — allowPlainHttpPrivate and the remote source', () => {
  let server: ReferenceServer;
  beforeAll(async () => {
    server = await startReferenceServer({ token: 'dev-token' });
  });
  afterAll(async () => {
    await server.stop();
  });

  function remoteRow(transport: 'http' | 'grpc', extra: Record<string, unknown> = {}): StoredIntegrationWithSecrets {
    const { source: sourceName, ...capabilities } = server.capabilities;
    return {
      ...row(
        'remote-source',
        {
          baseUrl: transport === 'http' ? server.httpUrl : server.grpcAddress,
          transport,
          sourceName,
          capabilities: { ...capabilities, capturedAt: '2026-09-06T12:00:00.000Z' },
          ...extra,
        },
        { bearerToken: 'dev-token' },
      ),
      lastHealthStatus: 'connected',
    };
  }

  async function resolveRemote(transport: 'http' | 'grpc', extra: Record<string, unknown> = {}) {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, remoteRow(transport, extra));
    return production(store).resolve(TENANT, 'remote');
  }

  it('in production, an http remote endpoint is refused without the opt-in', async () => {
    await expect(resolveRemote('http')).rejects.toThrow(/must be https/);
  });

  it('in production, the opt-in lifts the http client gate (the guard then holds reads to private addresses)', async () => {
    recorded.length = 0;
    const resolution = await resolveRemote('http', { allowPlainHttpPrivate: true });
    expect(resolution.status).toBe('ok');
    expect(recorded.at(-1)?.allowPlainHttpToPrivate).toBe(true);
  });

  it('never makes a gRPC channel plaintext', async () => {
    await expect(resolveRemote('grpc', { allowPlainHttpPrivate: true })).rejects.toThrow(/grpcs/);
  });
});
