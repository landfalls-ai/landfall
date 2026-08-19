// github.plugin.spec.ts — feature 20260818 (US2/US3). Injected fetch only;
// never a real GitHub call. Mirrors the fetch-injection pattern every
// adapter/plugin spec in this codebase already uses (e.g.
// libs/integrations/test/datadog-adapter.spec.ts).
import { GithubPlugin, type GithubPluginConfig } from '../src';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => headers[k.toLowerCase()] ?? null },
    json: async () => body,
  } as unknown as Response;
}

function config(token = 'itok-abc'): GithubPluginConfig {
  return { getInstallationToken: async () => token };
}

describe('GithubPlugin (feature 20260818)', () => {
  it('advertises all 9 operations (feature 20260818-202035, US5, T031: +listInstallationRepositories)', () => {
    const ops = new GithubPlugin(config()).operations().map((o) => o.operation);
    expect(ops).toEqual([
      'searchCode',
      'getFileContents',
      'listCommits',
      'listPullRequests',
      'getPullRequest',
      'diffCommit',
      'getBlame',
      'correlateDeploy',
      'listInstallationRepositories',
    ]);
  });

  it('listInstallationRepositories: raw pass-through against GET /installation/repositories, paginated', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { total_count: 2, repositories: [{ full_name: 'acme/checkout' }, { full_name: 'acme/billing' }] });
    }) as unknown as typeof fetch;
    const plugin = new GithubPlugin(config(), fetchImpl);

    const result = await plugin.invoke('listInstallationRepositories', {}, { tenantId: 't', actorId: 'a' });

    expect(result.source).toBe('github');
    expect(capturedUrl).toBe('https://api.github.com/installation/repositories?per_page=100');
    expect((result.raw as { repositories: unknown[] }).repositories).toHaveLength(2);
  });

  it('listInstallationRepositories: forwards an explicit page param', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { total_count: 0, repositories: [] });
    }) as unknown as typeof fetch;
    const plugin = new GithubPlugin(config(), fetchImpl);

    await plugin.invoke('listInstallationRepositories', { page: 2 }, { tenantId: 't', actorId: 'a' });

    expect(capturedUrl).toContain('page=2');
  });

  it('searchCode: raw pass-through, query scoped to owner/repo', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { total_count: 1, items: [{ path: 'src/foo.ts' }] });
    }) as unknown as typeof fetch;
    const plugin = new GithubPlugin(config(), fetchImpl);

    const result = await plugin.invoke('searchCode', { query: 'checkoutFailed', owner: 'acme', repo: 'checkout' }, { tenantId: 't', actorId: 'a' });

    expect(result.source).toBe('github');
    expect(result.partial).toBeUndefined();
    expect((result.raw as { items: unknown[] }).items).toHaveLength(1);
    expect(capturedUrl).toContain('/search/code?q=');
    expect(decodeURIComponent(capturedUrl)).toContain('repo:acme/checkout');
  });

  it('getFileContents: includes ref when given, omits it otherwise', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      return jsonResponse(200, { content: 'base64==' });
    }) as unknown as typeof fetch;
    const plugin = new GithubPlugin(config(), fetchImpl);

    await plugin.invoke('getFileContents', { owner: 'acme', repo: 'checkout', path: 'src/foo.ts' }, { tenantId: 't', actorId: 'a' });
    await plugin.invoke('getFileContents', { owner: 'acme', repo: 'checkout', path: 'src/foo.ts', ref: 'abc123' }, { tenantId: 't', actorId: 'a' });

    expect(urls[0]).toBe('https://api.github.com/repos/acme/checkout/contents/src/foo.ts');
    expect(urls[1]).toBe('https://api.github.com/repos/acme/checkout/contents/src/foo.ts?ref=abc123');
  });

  it('correlateDeploy: passes explicit SHAs straight to compare', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      return jsonResponse(200, { commits: [], files: [] });
    }) as unknown as typeof fetch;
    const plugin = new GithubPlugin(config(), fetchImpl);

    await plugin.invoke(
      'correlateDeploy',
      { owner: 'acme', repo: 'checkout', fromSha: 'aaa', toSha: 'bbb' },
      { tenantId: 't', actorId: 'a' },
    );

    expect(urls).toEqual(['https://api.github.com/repos/acme/checkout/compare/aaa...bbb']);
  });

  it('correlateDeploy: resolves timestamps to SHAs via listCommits first, then compares', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(url);
      if (url.includes('/commits?')) {
        // newest-first, as GitHub returns them
        return jsonResponse(200, [{ sha: 'newest' }, { sha: 'middle' }, { sha: 'oldest' }]);
      }
      return jsonResponse(200, { commits: [{ sha: 'middle' }] });
    }) as unknown as typeof fetch;
    const plugin = new GithubPlugin(config(), fetchImpl);

    await plugin.invoke(
      'correlateDeploy',
      { owner: 'acme', repo: 'checkout', fromTimestamp: '2026-08-01T00:00:00Z', toTimestamp: '2026-08-02T00:00:00Z' },
      { tenantId: 't', actorId: 'a' },
    );

    expect(calls[0]).toContain('/commits?since=');
    expect(calls[1]).toBe('https://api.github.com/repos/acme/checkout/compare/oldest...newest');
  });

  it('correlateDeploy: partial + error when no commits exist in the window', async () => {
    const fetchImpl = (async () => jsonResponse(200, [])) as unknown as typeof fetch;
    const plugin = new GithubPlugin(config(), fetchImpl);

    await expect(
      plugin.invoke(
        'correlateDeploy',
        { owner: 'acme', repo: 'checkout', fromTimestamp: '2026-08-01T00:00:00Z', toTimestamp: '2026-08-02T00:00:00Z' },
        { tenantId: 't', actorId: 'a' },
      ),
    ).rejects.toThrow(/could not resolve commits/);
  });

  it('getBlame: POSTs to the GraphQL endpoint and returns data verbatim', async () => {
    let capturedUrl = '';
    let capturedBody: Record<string, unknown> = {};
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      capturedUrl = url;
      capturedBody = JSON.parse(String(init?.body));
      return jsonResponse(200, { data: { repository: { object: { blame: { ranges: [] } } } } });
    }) as unknown as typeof fetch;
    const plugin = new GithubPlugin(config(), fetchImpl);

    const result = await plugin.invoke(
      'getBlame',
      { owner: 'acme', repo: 'checkout', path: 'src/foo.ts' },
      { tenantId: 't', actorId: 'a' },
    );

    expect(capturedUrl).toBe('https://api.github.com/graphql');
    expect(capturedBody.variables).toEqual({ owner: 'acme', repo: 'checkout', ref: 'HEAD', path: 'src/foo.ts' });
    expect(result.raw).toEqual({ repository: { object: { blame: { ranges: [] } } } });
  });

  it('getBlame: throws on a GraphQL-level error (PluginRegistry.invoke(), tested separately, is what turns a thrown error into partial:true)', async () => {
    const fetchImpl = (async () => jsonResponse(200, { errors: [{ message: 'boom' }] })) as unknown as typeof fetch;
    const plugin = new GithubPlugin(config(), fetchImpl);

    await expect(
      plugin.invoke('getBlame', { owner: 'acme', repo: 'checkout', path: 'x' }, { tenantId: 't', actorId: 'a' }),
    ).rejects.toThrow(/GraphQL error/);
  });

  it('a non-2xx REST response throws with the status in the message', async () => {
    const fetchImpl = (async () => jsonResponse(404, {})) as unknown as typeof fetch;
    const plugin = new GithubPlugin(config(), fetchImpl);

    await expect(
      plugin.invoke('getPullRequest', { owner: 'acme', repo: 'checkout', number: 1 }, { tenantId: 't', actorId: 'a' }),
    ).rejects.toThrow(/HTTP 404/);
  });

  it('rate-limit headers on a 403 are folded into the thrown error (research D12)', async () => {
    const fetchImpl = (async () =>
      jsonResponse(403, {}, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2000000000', 'retry-after': '30' })) as unknown as typeof fetch;
    const plugin = new GithubPlugin(config(), fetchImpl);

    await expect(
      plugin.invoke('listCommits', { owner: 'acme', repo: 'checkout' }, { tenantId: 't', actorId: 'a' }),
    ).rejects.toThrow(/rate limited.*retryAfter=30s/s);
  });

  it('an unknown operation is refused, not silently attempted', async () => {
    const plugin = new GithubPlugin(config(), (async () => jsonResponse(200, {})) as unknown as typeof fetch);
    await expect(plugin.invoke('deleteRepo', {}, { tenantId: 't', actorId: 'a' })).rejects.toThrow(
      /Unknown github operation/,
    );
  });
});
