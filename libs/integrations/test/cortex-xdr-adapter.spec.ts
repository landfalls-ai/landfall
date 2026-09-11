// cortex-xdr-adapter.spec.ts — 641-cortex-xdr-integration (epic #641, issue
// #646). Verify via POST {apiBase}/public_api/v1/incidents/get_incidents/
// with Authorization/x-xdr-auth-id headers (injected fetch; no real API
// call). Covers the M2 (capabilities)/M3 (full-origin apiBase)/S1
// (keyType fail-fast)/S6 (403 branch, request body shape) senior-review
// corrections.
import { CortexXdrIntegrationAdapter } from '../src';

function fetchReturning(ok: boolean, status: number): typeof fetch {
  return (async (url: string) => ({ ok, status, url } as unknown as Response)) as unknown as typeof fetch;
}

function rejectingFetch(message: string): typeof fetch {
  return (async () => {
    throw new Error(message);
  }) as unknown as typeof fetch;
}

describe('Cortex XDR adapter (641-cortex-xdr-integration)', () => {
  const a = new CortexXdrIntegrationAdapter();
  const validConfig = {
    apiKey: 'a-key',
    apiKeyId: '42',
    apiBase: 'https://api-example.xdr.us.paloaltonetworks.com',
    keyType: 'standard',
  };

  it('telemetry+security capabilities (M2) + secret apiKey/apiKeyId + url apiBase + select keyType', () => {
    expect(a.capabilities).toEqual(['telemetry', 'security']);
    expect(a.docsPath).toBe('integrations/cortex-xdr');
    expect(a.configSchema.fields.find((f) => f.key === 'apiKey')?.type).toBe('secret');
    expect(a.configSchema.fields.find((f) => f.key === 'apiKey')?.required).toBe(true);
    expect(a.configSchema.fields.find((f) => f.key === 'apiKeyId')?.type).toBe('secret');
    expect(a.configSchema.fields.find((f) => f.key === 'apiKeyId')?.required).toBe(true);
    // M3: apiBase, not fqdn — a full-origin URL field, required (no default host).
    expect(a.configSchema.fields.find((f) => f.key === 'fqdn')).toBeUndefined();
    expect(a.configSchema.fields.find((f) => f.key === 'apiBase')?.type).toBe('url');
    expect(a.configSchema.fields.find((f) => f.key === 'apiBase')?.required).toBe(true);
    expect(a.configSchema.fields.find((f) => f.key === 'keyType')?.type).toBe('select');
    expect(a.configSchema.fields.find((f) => f.key === 'keyType')?.options).toEqual(['standard', 'advanced']);
    expect(a.configSchema.fields.find((f) => f.key === 'webhookSecret')?.type).toBe('secret');
    expect(a.configSchema.fields.find((f) => f.key === 'webhookSecret')?.required).toBeFalsy();
  });

  it('connected on 2xx', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(true, 200) };
    const result = await a.verify(validConfig, ctx);
    expect(result.status).toBe('connected');
    expect(result.ok).toBe(true);
  });

  it('failed on 401 (bad key)', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 401) };
    const result = await a.verify(validConfig, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/401/);
  });

  it('failed on 403 with a message distinct from a generic host-unreachable one (S6)', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 403) };
    const result = await a.verify(validConfig, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/403/);
    expect(result.detail).toMatch(/lacks permission/);
    expect(result.detail).not.toMatch(/unreachable/);
  });

  it('failed on other non-2xx', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 500) };
    const result = await a.verify(validConfig, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/500/);
  });

  it('fails fast with NO network call when keyType is advanced (S1)', async () => {
    let called = false;
    const ctx = {
      tenantId: 't',
      fetchImpl: (async () => {
        called = true;
        return { ok: true, status: 200 } as Response;
      }) as unknown as typeof fetch,
    };
    const result = await a.verify({ ...validConfig, keyType: 'advanced' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/Advanced API keys are not yet supported/);
    expect(called).toBe(false);
  });

  it('failed with no network call when apiKey is missing', async () => {
    let called = false;
    const ctx = {
      tenantId: 't',
      fetchImpl: (async () => {
        called = true;
        return { ok: true, status: 200 } as Response;
      }) as unknown as typeof fetch,
    };
    const result = await a.verify({ ...validConfig, apiKey: undefined }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/apiKey required/);
    expect(called).toBe(false);
  });

  it('failed with no network call when apiKeyId is missing', async () => {
    let called = false;
    const ctx = {
      tenantId: 't',
      fetchImpl: (async () => {
        called = true;
        return { ok: true, status: 200 } as Response;
      }) as unknown as typeof fetch,
    };
    const result = await a.verify({ ...validConfig, apiKeyId: undefined }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/apiKeyId required/);
    expect(called).toBe(false);
  });

  it('failed with no network call when apiBase is missing', async () => {
    let called = false;
    const ctx = {
      tenantId: 't',
      fetchImpl: (async () => {
        called = true;
        return { ok: true, status: 200 } as Response;
      }) as unknown as typeof fetch,
    };
    const result = await a.verify({ ...validConfig, apiBase: undefined }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/apiBase required/);
    expect(called).toBe(false);
  });

  it('failed with the thrown message on a network/timeout error', async () => {
    const ctx = { tenantId: 't', fetchImpl: rejectingFetch('fetch failed: ECONNREFUSED') };
    const result = await a.verify(validConfig, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toBe('fetch failed: ECONNREFUSED');
  });

  it('targets {apiBase}/public_api/v1/incidents/get_incidents/, trailing slash stripped from apiBase (M3)', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const ctx = {
      tenantId: 't',
      fetchImpl: (async (url: string, init?: RequestInit) => {
        capturedUrl = url;
        capturedInit = init;
        return { ok: true, status: 200 } as Response;
      }) as unknown as typeof fetch,
    };
    await a.verify({ ...validConfig, apiBase: 'https://api-example.xdr.us.paloaltonetworks.com/' }, ctx);
    expect(capturedUrl).toBe('https://api-example.xdr.us.paloaltonetworks.com/public_api/v1/incidents/get_incidents/');
    expect((capturedInit?.headers as Record<string, string>)?.Authorization).toBe('a-key');
    expect((capturedInit?.headers as Record<string, string>)?.['x-xdr-auth-id']).toBe('42');
    // S6: filters:[] is part of the real request shape, matching the read plugin's own body.
    expect(JSON.parse(String(capturedInit?.body))).toEqual({
      request_data: { filters: [], search_from: 0, search_to: 1 },
    });
  });
});
