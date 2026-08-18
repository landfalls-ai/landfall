// github-app-auth.spec.ts — feature 20260818. No real JWT verification, no
// real GitHub calls: `fetch` is injected (mirrors datadog-adapter.spec.ts).
import { generateKeyPairSync } from 'node:crypto';
import { GithubAppAuth, signAppJwt, type GithubFetch } from '../src';
import type { AppConfigService } from '@landfall/config';

// A real key: `installationToken()` calls `signAppJwt`, which really signs —
// only the token-EXCHANGE call is faked (below), not the JWT signing step.
const TEST_PRIVATE_KEY = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs1',
  format: 'pem',
}) as string;

function fakeConfig(enabled: boolean): AppConfigService {
  return {
    githubApp: enabled
      ? { enabled: true, appId: '123', privateKey: TEST_PRIVATE_KEY, webhookSecret: 'whsec', appSlug: 'landfall' }
      : { enabled: false, appId: '', privateKey: '', webhookSecret: '', appSlug: '' },
  } as unknown as AppConfigService;
}

function fetchReturningToken(status: number, token: string, expiresAt: string): GithubFetch {
  return (async () =>
    ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => ({ token, expires_at: expiresAt }),
    }) as Response) as unknown as GithubFetch;
}

describe('signAppJwt', () => {
  it('produces a three-part RS256 JWT with iat/exp/iss claims', () => {
    const jwt = signAppJwt('123', TEST_PRIVATE_KEY, 1_000_000_000);
    const parts = jwt.split('.');
    expect(parts).toHaveLength(3);
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    expect(payload.iss).toBe('123');
    expect(payload.iat).toBeLessThan(payload.exp);
    expect(payload.exp - payload.iat).toBeLessThanOrEqual(10 * 60);
  });
});

describe('GithubAppAuth (feature 20260818)', () => {
  it('enabled mirrors AppConfigService.githubApp.enabled', () => {
    expect(new GithubAppAuth(fakeConfig(true)).enabled).toBe(true);
    expect(new GithubAppAuth(fakeConfig(false)).enabled).toBe(false);
  });

  it('throws rather than silently minting when the platform App is not configured', async () => {
    await expect(new GithubAppAuth(fakeConfig(false)).installationToken('42')).rejects.toThrow(
      /not configured/,
    );
  });

  it('mints via fetch and caches until shortly before expiry', async () => {
    let calls = 0;
    let nowMs = 1_000_000;
    const fetchImpl: GithubFetch = ((async () => {
      calls += 1;
      return {
        ok: true,
        status: 201,
        json: async () => ({ token: `tok-${calls}`, expires_at: new Date(nowMs + 60 * 60 * 1000).toISOString() }),
      } as Response;
    }) as unknown) as GithubFetch;
    const auth = new GithubAppAuth(fakeConfig(true), () => nowMs, fetchImpl);

    expect(await auth.installationToken('inst-1')).toBe('tok-1');
    expect(await auth.installationToken('inst-1')).toBe('tok-1'); // cached, fetch not re-invoked
    expect(calls).toBe(1);

    // Different installation ⇒ its own cache entry, its own mint.
    expect(await auth.installationToken('inst-2')).toBe('tok-2');
    expect(calls).toBe(2);

    // Advance past expiry minus the safety margin ⇒ re-minted.
    nowMs = 1_000_000 + 56 * 60 * 1000;
    expect(await auth.installationToken('inst-1')).toBe('tok-3');
    expect(calls).toBe(3);
  });

  it('throws when GitHub refuses the token exchange (revoked/uninstalled)', async () => {
    const auth = new GithubAppAuth(fakeConfig(true), () => 1_000_000, fetchReturningToken(404, '', ''));
    await expect(auth.installationToken('42')).rejects.toThrow(/HTTP 404/);
  });

  it('evict() forces a re-mint on next call; clearCache() evicts everything', async () => {
    let calls = 0;
    const fetchImpl: GithubFetch = ((async () => {
      calls += 1;
      return {
        ok: true,
        status: 201,
        json: async () => ({ token: `tok-${calls}`, expires_at: new Date(1_000_000 + 60 * 60 * 1000).toISOString() }),
      } as Response;
    }) as unknown) as GithubFetch;
    const auth = new GithubAppAuth(fakeConfig(true), () => 1_000_000, fetchImpl);

    await auth.installationToken('inst-1');
    auth.evict('inst-1');
    await auth.installationToken('inst-1');
    expect(calls).toBe(2);

    await auth.installationToken('inst-2');
    auth.clearCache();
    await auth.installationToken('inst-1');
    await auth.installationToken('inst-2');
    expect(calls).toBe(5);
  });

  describe('installationAccount (T013)', () => {
    it('resolves the org/user login an installation belongs to, via the App JWT (not an installation token)', async () => {
      let calledUrl = '';
      let calledAuth = '';
      const fetchImpl: GithubFetch = (async (url: string, init?: RequestInit) => {
        calledUrl = url;
        calledAuth = (init?.headers as Record<string, string>)?.Authorization ?? '';
        return {
          ok: true,
          status: 200,
          json: async () => ({ account: { login: 'landfalls-ai' } }),
        } as Response;
      }) as unknown as GithubFetch;
      const auth = new GithubAppAuth(fakeConfig(true), () => 1_000_000, fetchImpl);

      const result = await auth.installationAccount('154672421');
      expect(result).toEqual({ login: 'landfalls-ai' });
      expect(calledUrl).toBe('https://api.github.com/app/installations/154672421');
      expect(calledAuth).toMatch(/^Bearer /);
      // A real signed JWT, not an installation token — proven by shape (3 dot-separated parts).
      expect(calledAuth.replace('Bearer ', '').split('.')).toHaveLength(3);
    });

    it('throws rather than silently minting when the platform App is not configured', async () => {
      await expect(new GithubAppAuth(fakeConfig(false)).installationAccount('42')).rejects.toThrow(
        /not configured/,
      );
    });

    it('throws when GitHub refuses the lookup', async () => {
      const fetchImpl: GithubFetch = (async () =>
        ({ ok: false, status: 404, json: async () => ({}) }) as Response) as unknown as GithubFetch;
      const auth = new GithubAppAuth(fakeConfig(true), () => 1_000_000, fetchImpl);
      await expect(auth.installationAccount('42')).rejects.toThrow(/HTTP 404/);
    });

    it('throws when GitHub returns no account login (malformed/unexpected response)', async () => {
      const fetchImpl: GithubFetch = (async () =>
        ({ ok: true, status: 200, json: async () => ({}) }) as Response) as unknown as GithubFetch;
      const auth = new GithubAppAuth(fakeConfig(true), () => 1_000_000, fetchImpl);
      await expect(auth.installationAccount('42')).rejects.toThrow(/no account login/);
    });
  });
});
