// routes.test.ts — external callbacks win over query-parameter routes.
import { commsViewPatch } from '@landfall/org-ui';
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

describe('parseRoute: the Status tab merged into Comms (T043/T044)', () => {
  it('an old ?status=1 link lands on Comms, on its Sent view', () => {
    expect(at('/?status=1&slug=acme&incident=inc-1')).toEqual({ kind: 'comms', slug: 'acme', incident: 'inc-1', view: 'sent' });
  });

  it('?comms=1 opens the Draft view unless the address names the Sent view', () => {
    expect(at('/?comms=1&slug=acme&incident=inc-1')).toEqual({ kind: 'comms', slug: 'acme', incident: 'inc-1', view: 'draft' });
    expect(at('/?comms=1&slug=acme&incident=inc-1&view=sent')).toEqual({ kind: 'comms', slug: 'acme', incident: 'inc-1', view: 'sent' });
  });

  it('an explicit view on an old status link wins, so a choice made on the page survives a reload', () => {
    expect(at('/?status=1&slug=acme&incident=inc-1&view=draft')).toMatchObject({ kind: 'comms', view: 'draft' });
  });

  it('choosing Draft on an old status link survives a reload: the page writes the Comms address with the view', () => {
    // What the web host's writeQuery does to the address with the patch the page writes.
    const choose = (url: string, next: 'draft' | 'sent'): string => {
      const u = new URL(url, 'https://app.landfalls.test');
      const patch = commsViewPatch(next, u.searchParams.has('status'));
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === '') u.searchParams.delete(k);
        else u.searchParams.set(k, v);
      }
      return `${u.pathname}${u.search}`;
    };
    const old = '/?status=1&slug=acme&incident=inc-1';
    const draft = choose(old, 'draft');
    expect(draft).not.toContain('status=');
    expect(draft).toContain('comms=1');
    expect(at(draft)).toMatchObject({ kind: 'comms', slug: 'acme', incident: 'inc-1', view: 'draft' });
    expect(at(choose(draft, 'sent'))).toMatchObject({ kind: 'comms', view: 'sent' });
    // On a Comms address the view is written too, so both choices are in the address.
    expect(at(choose('/?comms=1&slug=acme&incident=inc-1', 'draft'))).toMatchObject({ kind: 'comms', view: 'draft' });
  });

  it('the host contract keeps href.status for one release and it builds the Comms Sent address', async () => {
    const { href } = await import('./routes');
    expect(href.status('acme', 'inc-1')).toBe('/?comms=1&slug=acme&incident=inc-1&view=sent');
    expect(href.comms('acme', 'inc-1')).toBe('/?comms=1&slug=acme&incident=inc-1');
  });
});
