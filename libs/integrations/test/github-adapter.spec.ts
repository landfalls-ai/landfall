// github-adapter.spec.ts — feature 20260818: verify via
// GET /installation/repositories (injected fetch + a fake GithubAppAuth, no
// real JWT signing / no real GitHub calls). Mirrors datadog-adapter.spec.ts.
import { GithubIntegrationAdapter, type GithubAppAuth } from '../src';

function fetchReturning(ok: boolean, status: number, json: unknown = {}): typeof fetch {
  return (async () => ({ ok, status, json: async () => json }) as Response) as unknown as typeof fetch;
}

function fakeAuth(opts: { enabled?: boolean; token?: string; throws?: boolean } = {}): GithubAppAuth {
  return {
    enabled: opts.enabled ?? true,
    installationToken: async (_installationId: string) => {
      if (opts.throws) throw new Error('installation revoked');
      return opts.token ?? 'itok-abc';
    },
    evict: () => {},
    clearCache: () => {},
  } as unknown as GithubAppAuth;
}

describe('GitHub adapter (feature 20260818)', () => {
  it('source-control capability + no secret field (research D2)', () => {
    const a = new GithubIntegrationAdapter(fakeAuth());
    expect(a.capabilities).toContain('source-control');
    expect(a.configSchema.fields.map((f) => f.key)).toEqual(['orgLogin', 'installationId']);
    expect(a.configSchema.fields.some((f) => f.type === 'secret')).toBe(false);
    expect(a.docsPath).toBe('integrations/github');
  });

  it('failed when installationId missing, without calling the platform auth at all', async () => {
    const a = new GithubIntegrationAdapter(fakeAuth());
    const r = await a.verify({}, { tenantId: 't' });
    expect(r.status).toBe('failed');
  });

  it('failed when the platform App itself is not configured', async () => {
    const a = new GithubIntegrationAdapter(fakeAuth({ enabled: false }));
    const r = await a.verify({ installationId: '42' }, { tenantId: 't' });
    expect(r.status).toBe('failed');
    expect(r.detail).toMatch(/not configured/);
  });

  it('connected when the installation token can list repositories', async () => {
    const a = new GithubIntegrationAdapter(fakeAuth());
    const r = await a.verify(
      { orgLogin: 'acme', installationId: '42' },
      { tenantId: 't', fetchImpl: fetchReturning(true, 200, { total_count: 7 }) },
    );
    expect(r.status).toBe('connected');
    expect(r.detail).toMatch(/7/);
  });

  it('failed on a non-2xx from GitHub, or when the installation token itself cannot be minted', async () => {
    const a = new GithubIntegrationAdapter(fakeAuth());
    expect(
      (
        await a.verify(
          { installationId: '42' },
          { tenantId: 't', fetchImpl: fetchReturning(false, 401) },
        )
      ).status,
    ).toBe('failed');

    const revoked = new GithubIntegrationAdapter(fakeAuth({ throws: true }));
    expect(
      (await revoked.verify({ installationId: '42' }, { tenantId: 't', fetchImpl: fetchReturning(true, 200) })).status,
    ).toBe('failed');
  });
});
