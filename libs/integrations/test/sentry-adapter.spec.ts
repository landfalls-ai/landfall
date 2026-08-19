// sentry-adapter.spec.ts — feature 20260819-121117: verify via GET
// /api/0/organizations/{orgSlug}/?detailed=0 with Bearer auth (injected fetch;
// no real API call).
import { SentryIntegrationAdapter } from '../src';

function fetchReturning(ok: boolean, status: number): typeof fetch {
  return (async (url: string) => ({ ok, status, url, json: async () => ({}) } as unknown as Response)) as unknown as typeof fetch;
}

function rejectingFetch(message: string): typeof fetch {
  return (async () => {
    throw new Error(message);
  }) as unknown as typeof fetch;
}

describe('Sentry adapter (20260819-121117)', () => {
  const a = new SentryIntegrationAdapter();

  it('telemetry capability + secret authToken + text orgSlug/projectSlug + url apiBase', () => {
    expect(a.capabilities).toContain('telemetry');
    expect(a.docsPath).toBe('integrations/sentry');
    expect(a.configSchema.fields.find((f) => f.key === 'authToken')?.type).toBe('secret');
    expect(a.configSchema.fields.find((f) => f.key === 'authToken')?.required).toBe(true);
    expect(a.configSchema.fields.find((f) => f.key === 'orgSlug')?.type).toBe('text');
    expect(a.configSchema.fields.find((f) => f.key === 'orgSlug')?.required).toBe(true);
    expect(a.configSchema.fields.find((f) => f.key === 'projectSlug')?.required).toBeFalsy();
    expect(a.configSchema.fields.find((f) => f.key === 'apiBase')?.type).toBe('url');
    expect(a.configSchema.fields.find((f) => f.key === 'apiBase')?.required).toBeFalsy();
  });

  it('connected on 200', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(true, 200) };
    const result = await a.verify({ authToken: 'tok', orgSlug: 'acme-inc' }, ctx);
    expect(result.status).toBe('connected');
    expect(result.ok).toBe(true);
  });

  it('failed on 401 (bad token)', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 401) };
    const result = await a.verify({ authToken: 'bad', orgSlug: 'acme-inc' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/401/);
  });

  it('failed on 403 (insufficient scope)', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 403) };
    const result = await a.verify({ authToken: 'tok', orgSlug: 'acme-inc' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/403/);
  });

  it('failed on 404 (unknown org slug)', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 404) };
    const result = await a.verify({ authToken: 'tok', orgSlug: 'no-such-org' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/404/);
    expect(result.detail).toContain('no-such-org');
  });

  it('failed on other non-2xx', async () => {
    const ctx = { tenantId: 't', fetchImpl: fetchReturning(false, 500) };
    const result = await a.verify({ authToken: 'tok', orgSlug: 'acme-inc' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/500/);
  });

  it('failed with no network call when authToken is missing', async () => {
    let called = false;
    const ctx = { tenantId: 't', fetchImpl: (async () => { called = true; return { ok: true, status: 200, json: async () => ({}) } as Response; }) as unknown as typeof fetch };
    const result = await a.verify({ orgSlug: 'acme-inc' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/authToken required/);
    expect(called).toBe(false);
  });

  it('failed with no network call when orgSlug is missing', async () => {
    let called = false;
    const ctx = { tenantId: 't', fetchImpl: (async () => { called = true; return { ok: true, status: 200, json: async () => ({}) } as Response; }) as unknown as typeof fetch };
    const result = await a.verify({ authToken: 'tok' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/orgSlug required/);
    expect(called).toBe(false);
  });

  it('failed with the thrown message on a network/timeout error', async () => {
    const ctx = { tenantId: 't', fetchImpl: rejectingFetch('fetch failed: ECONNREFUSED') };
    const result = await a.verify({ authToken: 'tok', orgSlug: 'acme-inc' }, ctx);
    expect(result.status).toBe('failed');
    expect(result.detail).toBe('fetch failed: ECONNREFUSED');
  });

  it('targets the self-hosted apiBase override when supplied, trailing slash stripped', async () => {
    let capturedUrl = '';
    const ctx = {
      tenantId: 't',
      fetchImpl: (async (url: string) => {
        capturedUrl = url;
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    };
    await a.verify({ authToken: 'tok', orgSlug: 'acme-inc', apiBase: 'https://sentry.internal.example.com/' }, ctx);
    expect(capturedUrl).toBe('https://sentry.internal.example.com/api/0/organizations/acme-inc/?detailed=0');
  });

  it('targets sentry.io by default', async () => {
    let capturedUrl = '';
    const ctx = {
      tenantId: 't',
      fetchImpl: (async (url: string) => {
        capturedUrl = url;
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }) as unknown as typeof fetch,
    };
    await a.verify({ authToken: 'tok', orgSlug: 'acme-inc' }, ctx);
    expect(capturedUrl).toBe('https://sentry.io/api/0/organizations/acme-inc/?detailed=0');
  });
});
