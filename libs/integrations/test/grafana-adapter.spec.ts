// grafana-adapter.spec.ts — 20260822-124217-grafana, T018: verify() calls /api/datasources (NOT
// /api/health — research.md R2) and correctly attaches the bearer token. Injected fetch only;
// never a real Grafana call.
import { GrafanaIntegrationAdapter } from '../src';

function fetchReturning(ok: boolean, status: number): typeof fetch {
  return (async (url: string) => ({ ok, status, url, json: async () => ({}) } as unknown as Response)) as unknown as typeof fetch;
}

function rejectingFetch(message: string): typeof fetch {
  return (async () => {
    throw new Error(message);
  }) as unknown as typeof fetch;
}

describe('Grafana adapter (20260822-124217-grafana)', () => {
  const a = new GrafanaIntegrationAdapter();

  it('telemetry capability + url baseUrl (required) + secret serviceAccountToken (required)', () => {
    expect(a.capabilities).toContain('telemetry');
    expect(a.docsPath).toBe('integrations/grafana');
    expect(a.configSchema.fields.find((f) => f.key === 'baseUrl')?.type).toBe('url');
    expect(a.configSchema.fields.find((f) => f.key === 'baseUrl')?.required).toBe(true);
    expect(a.configSchema.fields.find((f) => f.key === 'serviceAccountToken')?.type).toBe('secret');
    expect(a.configSchema.fields.find((f) => f.key === 'serviceAccountToken')?.required).toBe(true);
  });

  it('connected on 200', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(true, 200) };
    const result = await a.verify({ baseUrl: 'http://grafana:3000', serviceAccountToken: 'glsa_x' }, ctx);
    expect(result.status).toBe('connected');
    expect(result.ok).toBe(true);
  });

  it('calls /api/datasources, NOT /api/health (research.md R2 — /api/health answers 200 for a garbage token)', async () => {
    let capturedUrl = '';
    const ctx = {
      tenantId: 't',
      fetchImpl: (async (url: string) => {
        capturedUrl = url;
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    };
    await a.verify({ baseUrl: 'http://grafana:3000', serviceAccountToken: 'glsa_x' }, ctx);
    expect(capturedUrl).toBe('http://grafana:3000/api/datasources');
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
    await a.verify({ baseUrl: 'http://grafana:3000/', serviceAccountToken: 'glsa_x' }, ctx);
    expect(capturedUrl).toBe('http://grafana:3000/api/datasources');
  });

  it('attaches the bearer token header on the verify call', async () => {
    let capturedHeaders: Record<string, string> = {};
    const ctx = {
      tenantId: 't',
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        capturedHeaders = (init?.headers as Record<string, string>) ?? {};
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    };
    await a.verify({ baseUrl: 'http://grafana:3000', serviceAccountToken: 'glsa_secret' }, ctx);
    expect(capturedHeaders['Authorization']).toBe('Bearer glsa_secret');
  });

  it('failed on 401 (token rejected)', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 401) };
    const result = await a.verify({ baseUrl: 'http://grafana:3000', serviceAccountToken: 'glsa_x' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/401/);
  });

  it('failed on 403 (Viewer role rejects a call it should never even attempt to write, defense-in-depth confirmation — research.md R3)', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 403) };
    const result = await a.verify({ baseUrl: 'http://grafana:3000', serviceAccountToken: 'glsa_x' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/403/);
  });

  it('failed on other non-2xx', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 503) };
    const result = await a.verify({ baseUrl: 'http://grafana:3000', serviceAccountToken: 'glsa_x' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/503/);
  });

  it('failed with no network call when baseUrl is missing', async () => {
    let called = false;
    const ctx = { tenantId: 't', fetchImpl: (async () => { called = true; return { ok: true, status: 200, json: async () => ({}) } as Response; }) as unknown as typeof fetch };
    const result = await a.verify({ serviceAccountToken: 'glsa_x' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/baseUrl required/);
    expect(called).toBe(false);
  });

  it('failed with no network call when serviceAccountToken is missing', async () => {
    let called = false;
    const ctx = { tenantId: 't', fetchImpl: (async () => { called = true; return { ok: true, status: 200, json: async () => ({}) } as Response; }) as unknown as typeof fetch };
    const result = await a.verify({ baseUrl: 'http://grafana:3000' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/serviceAccountToken required/);
    expect(called).toBe(false);
  });

  it('failed with the thrown message on a network/timeout error', async () => {
    const ctx = { tenantId: 't', fetchImpl: rejectingFetch('fetch failed: ECONNREFUSED') };
    const result = await a.verify({ baseUrl: 'http://grafana:3000', serviceAccountToken: 'glsa_x' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toBe('fetch failed: ECONNREFUSED');
  });
});
