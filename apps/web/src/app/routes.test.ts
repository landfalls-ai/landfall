// routes.test.ts — external callbacks win over query-parameter routes.
import { parseRoute } from './routes';

function at(url: string): ReturnType<typeof parseRoute> {
  const u = new URL(url, 'https://app.landfalls.test');
  (globalThis as { window?: unknown }).window = { location: { pathname: u.pathname, search: u.search } };
  return parseRoute();
}

describe('parseRoute: external callbacks are matched by path first (2026-09-28)', () => {
  it('a CLI handoff with ?org= is the handoff page, not the org dashboard', () => {
    expect(at('/cli-auth?nonce=n-1&org=acme').kind).toBe('cli-auth');
    expect(at('/cli-auth?port=45678&nonce=n-1&org=acme').kind).toBe('cli-auth');
  });

  it('a tenant sign-in landing with ?org= keeps its token and org', () => {
    expect(at('/auth/sso/complete?token=t&org=acme&returnTo=%2Fx')).toEqual({
      kind: 'sso-complete',
      token: 't',
      refreshToken: null,
      org: 'acme',
      returnTo: '/x',
    });
  });

  it('the query routes still work on the root path', () => {
    expect(at('/?org=1&slug=acme').kind).toBe('org');
    expect(at('/?warroom=1&slug=acme&incident=i').kind).toBe('warroom');
  });
});
