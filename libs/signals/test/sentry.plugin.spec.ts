// sentry.plugin.spec.ts — feature 20260819-121117. Injected fetch only;
// never a real Sentry call. Mirrors github.plugin.spec.ts's fetch-injection
// pattern (the only spec currently under libs/signals/test/).
import { SentryPlugin, type SentryPluginConfig } from '../src';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => headers[k.toLowerCase()] ?? null },
    json: async () => body,
  } as unknown as Response;
}

function config(overrides: Partial<SentryPluginConfig> = {}): SentryPluginConfig {
  return {
    apiBase: 'https://sentry.io',
    authToken: 'sntrys_abc123',
    orgSlug: 'acme-inc',
    defaultProjectSlug: 'backend',
    ...overrides,
  };
}

const CTX = { tenantId: 't', actorId: 'a' };

describe('SentryPlugin (feature 20260819-121117)', () => {
  it('advertises exactly listIssues and listIssueEvents', () => {
    const ops = new SentryPlugin(config()).operations().map((o) => o.operation);
    expect(ops).toEqual(['listIssues', 'listIssueEvents']);
  });

  it('listIssues: raw pass-through against the project-scoped issues endpoint, using the default project', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, [{ id: '1', title: 'ReferenceError' }]);
    }) as unknown as typeof fetch;
    const plugin = new SentryPlugin(config(), fetchImpl);

    const result = await plugin.invoke('listIssues', {}, CTX);

    expect(result.source).toBe('sentry');
    expect(capturedUrl).toBe('https://sentry.io/api/0/projects/acme-inc/backend/issues/?query=is%3Aunresolved');
    expect(result.raw).toEqual([{ id: '1', title: 'ReferenceError' }]);
  });

  it('listIssues: forwards an explicit projectSlug, overriding the connection default', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, []);
    }) as unknown as typeof fetch;
    const plugin = new SentryPlugin(config(), fetchImpl);

    await plugin.invoke('listIssues', { projectSlug: 'frontend' }, CTX);

    expect(capturedUrl).toContain('/api/0/projects/acme-inc/frontend/issues/');
  });

  it('listIssues: forwards query/sort/statsPeriod/limit/cursor params', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, []);
    }) as unknown as typeof fetch;
    const plugin = new SentryPlugin(config(), fetchImpl);

    await plugin.invoke('listIssues', { query: 'is:unresolved level:error', sort: 'freq', statsPeriod: '14d', limit: 25, cursor: 'abc' }, CTX);

    const url = new URL(capturedUrl);
    expect(url.searchParams.get('query')).toBe('is:unresolved level:error');
    expect(url.searchParams.get('sort')).toBe('freq');
    expect(url.searchParams.get('statsPeriod')).toBe('14d');
    expect(url.searchParams.get('limit')).toBe('25');
    expect(url.searchParams.get('cursor')).toBe('abc');
  });

  it('listIssues: throws when no projectSlug is given and the connection has no default', async () => {
    const plugin = new SentryPlugin(config({ defaultProjectSlug: undefined }));
    await expect(plugin.invoke('listIssues', {}, CTX)).rejects.toThrow(/projectSlug is required/);
  });

  it('listIssueEvents: raw pass-through against the organization-scoped events endpoint', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, [{ eventID: 'abc', message: 'boom' }]);
    }) as unknown as typeof fetch;
    const plugin = new SentryPlugin(config(), fetchImpl);

    const result = await plugin.invoke('listIssueEvents', { issueId: '1117540176', full: 'true' }, CTX);

    expect(capturedUrl).toBe('https://sentry.io/api/0/organizations/acme-inc/issues/1117540176/events/?full=true');
    expect(result.raw).toEqual([{ eventID: 'abc', message: 'boom' }]);
  });

  it('listIssueEvents: throws when issueId is missing', async () => {
    const plugin = new SentryPlugin(config());
    await expect(plugin.invoke('listIssueEvents', {}, CTX)).rejects.toThrow(/issueId is required/);
  });

  it('sends the bearer auth token header', async () => {
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return jsonResponse(200, []);
    }) as unknown as typeof fetch;
    const plugin = new SentryPlugin(config({ authToken: 'sntrys_xyz' }), fetchImpl);

    await plugin.invoke('listIssues', {}, CTX);

    expect(capturedHeaders['Authorization']).toBe('Bearer sntrys_xyz');
  });

  it('targets a self-hosted apiBase override', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, []);
    }) as unknown as typeof fetch;
    const plugin = new SentryPlugin(config({ apiBase: 'https://sentry.internal.example.com' }), fetchImpl);

    await plugin.invoke('listIssues', {}, CTX);

    expect(capturedUrl.startsWith('https://sentry.internal.example.com/api/0/projects/')).toBe(true);
  });

  it('a non-2xx response throws with the status and path in the message (surfaced verbatim, not swallowed)', async () => {
    const fetchImpl = (async () => jsonResponse(404, { detail: 'not found' })) as unknown as typeof fetch;
    const plugin = new SentryPlugin(config(), fetchImpl);

    await expect(plugin.invoke('listIssues', {}, CTX)).rejects.toThrow(/Sentry HTTP 404/);
  });

  it('an unknown operation throws', async () => {
    const plugin = new SentryPlugin(config());
    await expect(plugin.invoke('deleteIssue', {}, CTX)).rejects.toThrow(/Unknown sentry operation/);
  });
});
