// vault-secrets-backend.spec.ts — the HTTP shape of VaultSecretsBackend and
// the resolver's fail-closed rules, with `fetch` stubbed (pluggable-core
// T028/T030). The real KV v2 round trip against OpenBao is
// test/integration/vault-secrets-backend-conformance.integration-spec.ts.
import type { AppConfigService } from '@landfall/config';
import { InMemorySecretsBackend } from '../integrations/in-memory-secrets-backend';
import { resolveSecretsBackend } from './resolve-secrets-backend';
import {
  VaultSecretsBackend,
  VaultSecretsBackendError,
  VaultSecretsBackendUnavailableError,
} from './vault-secrets-backend';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function stubFetch(
  respond: (call: Call) => { status: number; body?: unknown },
): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(call);
    const { status, body } = respond(call);
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const options = { addr: 'http://bao:8200/', token: 'root', mount: 'secret' };

describe('VaultSecretsBackend', () => {
  it('refuses to construct without an address or token, naming the variable', () => {
    expect(() => new VaultSecretsBackend({ ...options, addr: '' })).toThrow(VaultSecretsBackendUnavailableError);
    expect(() => new VaultSecretsBackend({ ...options, addr: '' })).toThrow(/VAULT_ADDR/);
    expect(() => new VaultSecretsBackend({ ...options, token: ' ' })).toThrow(/VAULT_TOKEN/);
  });

  it('put() POSTs { data } to /v1/<mount>/data/landfall/<ref> with the token header', async () => {
    const { fetchImpl, calls } = stubFetch(() => ({ status: 200, body: { data: { version: 1 } } }));
    const backend = new VaultSecretsBackend(options, fetchImpl);
    const ref = 'landfall/tenants/t1/integrations/datadog';
    await expect(backend.put(ref, { apiKey: 'k' })).resolves.toBe(ref);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toBe('http://bao:8200/v1/secret/data/landfall/landfall/tenants/t1/integrations/datadog');
    expect(calls[0].headers['X-Vault-Token']).toBe('root');
    expect(JSON.parse(calls[0].body!)).toEqual({ data: { apiKey: 'k' } });
  });

  it('get() returns data.data and maps 404 to {}', async () => {
    const { fetchImpl } = stubFetch((call) =>
      call.url.endsWith('/missing')
        ? { status: 404, body: { errors: [] } }
        : { status: 200, body: { data: { data: { apiKey: 'k' }, metadata: { version: 1 } } } },
    );
    const backend = new VaultSecretsBackend(options, fetchImpl);
    await expect(backend.get('present')).resolves.toEqual({ apiKey: 'k' });
    await expect(backend.get('missing')).resolves.toEqual({});
  });

  it('get() treats a soft-deleted latest version (data.data: null) as {}', async () => {
    const { fetchImpl } = stubFetch(() => ({ status: 200, body: { data: { data: null } } }));
    await expect(new VaultSecretsBackend(options, fetchImpl).get('x')).resolves.toEqual({});
  });

  it('get() fails closed on any non-404 error with the typed error (FR-015)', async () => {
    const { fetchImpl } = stubFetch(() => ({ status: 403, body: { errors: ['permission denied'] } }));
    const backend = new VaultSecretsBackend(options, fetchImpl);
    await expect(backend.get('x')).rejects.toBeInstanceOf(VaultSecretsBackendError);
    await expect(backend.get('x')).rejects.toThrow(/HTTP 403: permission denied/);
  });

  it('delete() hits the metadata path and is idempotent on 404', async () => {
    const { fetchImpl, calls } = stubFetch(() => ({ status: 404 }));
    const backend = new VaultSecretsBackend(options, fetchImpl);
    await expect(backend.delete('a/b')).resolves.toBeUndefined();
    expect(calls[0].method).toBe('DELETE');
    expect(calls[0].url).toBe('http://bao:8200/v1/secret/metadata/landfall/a/b');
  });

  it('percent-encodes each ref segment so a ref cannot escape its path', async () => {
    const { fetchImpl, calls } = stubFetch(() => ({ status: 200, body: { data: { data: {} } } }));
    const backend = new VaultSecretsBackend(options, fetchImpl);
    await backend.get('tenants/a b/..?x=1');
    expect(calls[0].url).toBe('http://bao:8200/v1/secret/data/landfall/tenants/a%20b/..%3Fx%3D1');
  });
});

describe('resolveSecretsBackend', () => {
  function config(backend: string, vault = { addr: '', token: '', mount: 'secret' }): AppConfigService {
    return {
      integrationSecrets: { backend },
      nodeEnv: 'test',
      vault,
    } as unknown as AppConfigService;
  }

  it('memory -> InMemorySecretsBackend', () => {
    expect(resolveSecretsBackend(config('memory'))).toBeInstanceOf(InMemorySecretsBackend);
  });

  it('vault with companions -> VaultSecretsBackend', () => {
    expect(
      resolveSecretsBackend(config('vault', { addr: 'http://localhost:8200', token: 'root', mount: 'secret' })),
    ).toBeInstanceOf(VaultSecretsBackend);
  });

  it('vault without VAULT_ADDR / VAULT_TOKEN fails closed naming the variable', () => {
    expect(() => resolveSecretsBackend(config('vault'))).toThrow(/INTEGRATION_SECRETS_BACKEND=vault.*VAULT_ADDR/);
    expect(() =>
      resolveSecretsBackend(config('vault', { addr: 'http://localhost:8200', token: '', mount: 'secret' })),
    ).toThrow(/VAULT_TOKEN/);
  });

  it('an unknown value names the variable and the accepted values', () => {
    expect(() => resolveSecretsBackend(config('infisical'))).toThrow(
      /INTEGRATION_SECRETS_BACKEND="infisical".*aws, memory, vault/,
    );
  });
});
