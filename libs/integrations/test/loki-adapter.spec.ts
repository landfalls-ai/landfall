// loki-adapter.spec.ts — 20260821-160438-loki, T017: verify() calls /loki/api/v1/labels (NOT
// /ready — research.md R11) and correctly attaches X-Scope-OrgID when tenantId is present.
// Injected fetch only; never a real Loki call.
import { LokiIntegrationAdapter } from '../src';

function fetchReturning(ok: boolean, status: number): typeof fetch {
  return (async (url: string) => ({ ok, status, url, json: async () => ({}) } as unknown as Response)) as unknown as typeof fetch;
}

function rejectingFetch(message: string): typeof fetch {
  return (async () => {
    throw new Error(message);
  }) as unknown as typeof fetch;
}

describe('Loki adapter (20260821-160438-loki)', () => {
  const a = new LokiIntegrationAdapter();

  it('telemetry capability + url baseUrl (required) + text tenantId + secret bearerToken + text/secret basic auth (all optional)', () => {
    expect(a.capabilities).toContain('telemetry');
    expect(a.docsPath).toBe('integrations/loki');
    expect(a.configSchema.fields.find((f) => f.key === 'baseUrl')?.type).toBe('url');
    expect(a.configSchema.fields.find((f) => f.key === 'baseUrl')?.required).toBe(true);
    expect(a.configSchema.fields.find((f) => f.key === 'tenantId')?.type).toBe('text');
    expect(a.configSchema.fields.find((f) => f.key === 'tenantId')?.required).toBeFalsy();
    expect(a.configSchema.fields.find((f) => f.key === 'bearerToken')?.type).toBe('secret');
    expect(a.configSchema.fields.find((f) => f.key === 'bearerToken')?.required).toBeFalsy();
    expect(a.configSchema.fields.find((f) => f.key === 'basicAuthUsername')?.type).toBe('text');
    expect(a.configSchema.fields.find((f) => f.key === 'basicAuthPassword')?.type).toBe('secret');
  });

  it('connected on 200', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(true, 200) };
    const result = await a.verify({ baseUrl: 'http://loki:3100' }, ctx);
    expect(result.status).toBe('connected');
    expect(result.ok).toBe(true);
  });

  it('calls /loki/api/v1/labels, NOT /ready (research.md R11 — /ready cannot detect a tenancy/auth failure)', async () => {
    let capturedUrl = '';
    const ctx = {
      tenantId: 't',
      fetchImpl: (async (url: string) => {
        capturedUrl = url;
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    };
    await a.verify({ baseUrl: 'http://loki:3100' }, ctx);
    expect(capturedUrl).toBe('http://loki:3100/loki/api/v1/labels');
  });

  it('strips a trailing slash from baseUrl before appending the path', async () => {
    let capturedUrl = '';
    const ctx = {
      tenantId: 't',
      fetchImpl: (async (url: string) => {
        capturedUrl = url;
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    };
    await a.verify({ baseUrl: 'http://loki:3100/' }, ctx);
    expect(capturedUrl).toBe('http://loki:3100/loki/api/v1/labels');
  });

  it('attaches X-Scope-OrgID when tenantId is present (research.md R11)', async () => {
    let capturedHeaders: Record<string, string> = {};
    const ctx = {
      tenantId: 't',
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    };
    await a.verify({ baseUrl: 'http://loki:3100', tenantId: 'acme' }, ctx);
    expect(capturedHeaders['X-Scope-OrgID']).toBe('acme');
  });

  it("sends no X-Scope-OrgID when tenantId is absent (this deployment's own Loki runs auth_enabled: false)", async () => {
    let capturedHeaders: Record<string, string> = {};
    const ctx = {
      tenantId: 't',
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    };
    await a.verify({ baseUrl: 'http://loki:3100' }, ctx);
    expect(capturedHeaders['X-Scope-OrgID']).toBeUndefined();
  });

  it('sends a bearer token header when configured', async () => {
    let capturedHeaders: Record<string, string> = {};
    const ctx = {
      tenantId: 't',
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    };
    await a.verify({ baseUrl: 'http://loki:3100', bearerToken: 'secret-token' }, ctx);
    expect(capturedHeaders['Authorization']).toBe('Bearer secret-token');
  });

  it('sends a basic auth header when configured and no bearer token is set', async () => {
    let capturedHeaders: Record<string, string> = {};
    const ctx = {
      tenantId: 't',
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    };
    await a.verify({ baseUrl: 'http://loki:3100', basicAuthUsername: 'u', basicAuthPassword: 'p' }, ctx);
    expect(capturedHeaders['Authorization']).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`);
  });

  it('failed on 401 (tenant/auth rejected — the exact outcome R11 requires be detectable)', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 401) };
    const result = await a.verify({ baseUrl: 'http://loki:3100' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/401/);
  });

  it('failed on 403', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 403) };
    const result = await a.verify({ baseUrl: 'http://loki:3100' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/403/);
  });

  it('failed on other non-2xx', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 503) };
    const result = await a.verify({ baseUrl: 'http://loki:3100' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/503/);
  });

  it('failed with no network call when baseUrl is missing', async () => {
    let called = false;
    const ctx = { tenantId: 't', fetchImpl: (async () => { called = true; return { ok: true, status: 200, json: async () => ({}) } as Response; }) as unknown as typeof fetch };
    const result = await a.verify({}, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/baseUrl required/);
    expect(called).toBe(false);
  });

  it('failed with the thrown message on a network/timeout error', async () => {
    const ctx = { tenantId: 't', fetchImpl: rejectingFetch('fetch failed: ECONNREFUSED') };
    const result = await a.verify({ baseUrl: 'http://loki:3100' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toBe('fetch failed: ECONNREFUSED');
  });
});
