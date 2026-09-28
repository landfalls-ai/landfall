// Feature 043, task T024 — safe-fetch against a LOCAL hostile server.
//
// Every case here is a real SSRF technique. The assertion that matters is not
// "an error was thrown" but **that no connection was attempted to a forbidden
// destination** — a test that only checks the error cannot distinguish
// "refused before connecting" from "connected, then refused", and only the
// first is a control. That is what `onConnect` exists for.

import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { classifyAddress, classifyHostname } from '../src/ip-policy';
import { resolveAndValidate, safeFetch, SafeFetchError, SIZE_CAPS } from '../src/safe-fetch';

// ── The test seam, and why it is honest ───────────────────────────────────
// A hostile-server test must stand its server up somewhere, and every address
// available to it (127.0.0.1 included) is one the real policy correctly
// refuses. So the classifier is injected: it permits EXACTLY the loopback
// listener these tests own, and delegates every other decision to the real
// production functions. The redirect-into-metadata, mixed-resolution and
// forbidden-range cases below are therefore still judged by production rules —
// only "may I talk to my own test server" is answered differently.
const allowOwnListener = {
  classifyAddressOverride: (address: string) =>
    address === '127.0.0.1' ? ({ allowed: true } as const) : classifyAddress(address),
  classifyHostnameOverride: (hostname: string) =>
    hostname === '127.0.0.1' ? ({ allowed: true } as const) : classifyHostname(hostname),
};

/** Every destination safe-fetch actually opened a socket to, in order. */
function recorder() {
  const connections: string[] = [];
  return {
    connections,
    onConnect: (info: { address: string }) => {
      connections.push(info.address);
    },
  };
}

/** The permissive options a local plain-text stand-in server needs. */
const LOCAL = { allowInsecureHttp: true, timeoutMs: 2_000, ...allowOwnListener } as const;

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

describe('safeFetch — scheme policy (FR-031)', () => {
  it('refuses http:// by default, before resolving anything', async () => {
    const rec = recorder();
    await expect(
      safeFetch('http://example.test/.well-known/openid-configuration', {
        onConnect: rec.onConnect,
      }),
    ).rejects.toMatchObject({ reason: 'scheme_not_https' });
    expect(rec.connections).toHaveLength(0);
  });

  it('refuses a non-http(s) scheme even with the insecure override on', async () => {
    for (const url of ['file:///etc/passwd', 'gopher://x.test/', 'ftp://x.test/']) {
      await expect(safeFetch(url, { allowInsecureHttp: true })).rejects.toMatchObject({
        reason: 'scheme_not_https',
      });
    }
  });
});

describe('safeFetch — forbidden destinations (FR-032)', () => {
  // The most important row in this file.
  it('refuses the cloud instance metadata service WITHOUT connecting', async () => {
    const rec = recorder();
    await expect(
      safeFetch('https://169.254.169.254/latest/meta-data/iam/security-credentials/', {
        onConnect: rec.onConnect,
      }),
    ).rejects.toMatchObject({ reason: 'hostname_refused', addressReason: 'link-local' });
    expect(rec.connections).toHaveLength(0);
  });

  it.each([
    ['https://127.0.0.1/x'],
    ['https://[::1]/x'],
    ['https://10.0.0.1/x'],
    ['https://192.168.1.1/x'],
    ['https://172.16.0.5/x'],
    ['https://100.64.0.1/x'],
    ['https://[::ffff:169.254.169.254]/x'],
    ['https://[fd00::1]/x'],
    ['https://localhost/x'],
    ['https://vault.internal/x'],
    ['https://printer.local/x'],
  ])('refuses %s without connecting', async (url) => {
    const rec = recorder();
    await expect(safeFetch(url, { onConnect: rec.onConnect })).rejects.toBeInstanceOf(
      SafeFetchError,
    );
    expect(rec.connections).toHaveLength(0);
  });
});

describe('safeFetch — redirects (FR-033)', () => {
  let hostile: Server;
  let port: number;

  beforeAll(async () => {
    hostile = createServer((req, res) => {
      const url = req.url ?? '/';
      if (url === '/to-metadata') {
        // A permitted first hop redirecting into the metadata service. The
        // whole point of re-validating every hop.
        res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
        return;
      }
      if (url === '/to-loopback') {
        // 127.0.0.2, not .1: the test seam permits exactly the listener these
        // tests own, so this hop is judged by the REAL loopback rule.
        res.writeHead(302, { location: 'http://127.0.0.2:1/x' });
        res.end();
        return;
      }
      if (url.startsWith('/loop')) {
        const n = Number(url.slice(5) || '0');
        res.writeHead(302, { location: `/loop${n + 1}` });
        res.end();
        return;
      }
      if (url === '/no-location') {
        res.writeHead(302);
        res.end();
        return;
      }
      if (url === '/huge') {
        res.writeHead(200, { 'content-type': 'application/json' });
        // Far beyond every cap, streamed — so `content-length` is absent and
        // the cap must be enforced by aborting the READ.
        const chunk = 'x'.repeat(64 * 1024);
        let sent = 0;
        const pump = () => {
          while (sent < 4 * 1024 * 1024) {
            sent += chunk.length;
            if (!res.write(chunk)) {
              res.once('drain', pump);
              return;
            }
          }
          res.end();
        };
        pump();
        return;
      }
      if (url === '/declared-huge') {
        res.writeHead(200, {
          'content-type': 'application/json',
          'content-length': String(10 * 1024 * 1024),
        });
        res.end('{}');
        return;
      }
      if (url === '/never') {
        // Accept the connection and answer nothing, ever.
        return;
      }
      if (url === '/html') {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html>not a discovery document</html>');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, path: url }));
    });
    port = await listen(hostile);
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => hostile.close(() => resolve()));
  });

  it('refuses a redirect chain that lands on the metadata service, and never connects to it', async () => {
    const rec = recorder();
    await expect(
      safeFetch(`http://127.0.0.1:${port}/to-metadata`, { ...LOCAL, onConnect: rec.onConnect }),
    ).rejects.toMatchObject({ reason: 'hostname_refused' });
    // The first hop is a permitted destination and IS connected to; the second
    // never is. That distinction is the control.
    expect(rec.connections).toEqual(['127.0.0.1']);
  });

  it('refuses a redirect into loopback', async () => {
    await expect(
      safeFetch(`http://127.0.0.1:${port}/to-loopback`, LOCAL),
    ).rejects.toMatchObject({ reason: 'hostname_refused' });
  });

  it('bounds the number of hops', async () => {
    const rec = recorder();
    await expect(
      safeFetch(`http://127.0.0.1:${port}/loop0`, {
        ...LOCAL,
        maxRedirects: 3,
        onConnect: rec.onConnect,
      }),
    ).rejects.toMatchObject({ reason: 'too_many_redirects' });
    expect(rec.connections.length).toBeLessThanOrEqual(4);
  });

  it('refuses a redirect with no Location header', async () => {
    await expect(
      safeFetch(`http://127.0.0.1:${port}/no-location`, LOCAL),
    ).rejects.toMatchObject({ reason: 'redirect_without_location' });
  });

  it('aborts an unbounded response AT the cap (FR-036)', async () => {
    await expect(
      safeFetch(`http://127.0.0.1:${port}/huge`, { ...LOCAL, maxBytes: SIZE_CAPS.discovery }),
    ).rejects.toMatchObject({ reason: 'response_too_large' });
  });

  it('refuses a response that DECLARES more than the cap, before reading it', async () => {
    await expect(
      safeFetch(`http://127.0.0.1:${port}/declared-huge`, { ...LOCAL, maxBytes: SIZE_CAPS.jwks }),
    ).rejects.toMatchObject({ reason: 'response_too_large' });
  });

  it('times out a host that never responds (FR-035)', async () => {
    await expect(
      safeFetch(`http://127.0.0.1:${port}/never`, { ...LOCAL, timeoutMs: 400 }),
    ).rejects.toMatchObject({ reason: 'timeout' });
  });

  it('refuses an unexpected content type', async () => {
    await expect(
      safeFetch(`http://127.0.0.1:${port}/html`, {
        ...LOCAL,
        acceptContentTypes: ['application/json'],
      }),
    ).rejects.toMatchObject({ reason: 'unexpected_content_type' });
  });

  it('succeeds on an ordinary permitted response', async () => {
    const result = await safeFetch(`http://127.0.0.1:${port}/fine`, {
      ...LOCAL,
      acceptContentTypes: ['application/json'],
    });
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ ok: true, path: '/fine' });
  });
});

describe("safeFetch/resolveAndValidate — addressPolicy tiers (specs/106-url-ssrf-boundary, epic #331 review finding E1)", () => {
  // The exact scenario E1 exists to fix: a self-hosted Prometheus/Loki/Grafana
  // reachable ONLY on the org's private network must be connectable under
  // 'allow-private', while an attacker-reachable provider (modelled here as a
  // Buzz-relay-shaped URL) stays refused under the default 'public-only' tier
  // — proving the per-provider-class policy end to end, not just that the
  // classifier answers differently in isolation.
  let privateServer: Server;
  let privatePort: number;

  beforeAll(async () => {
    privateServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    // 127.0.0.1 is loopback, not "private" — the classifier requires a real
    // RFC1918 address for the 'private' reason this suite is proving, so this
    // one server is reached at BOTH its real loopback address (refused even
    // under allow-private, since loopback and addressPolicy are orthogonal)
    // and via the classifier override below, which stands in for a real
    // 10.0.0.0/8 host reachable only inside the org's network.
    privatePort = await listen(privateServer);
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => privateServer.close(() => resolve()));
  });

  // Stands in for "the DNS name resolves to a real private-network address" —
  // the override delegates every OTHER decision to the real classifier
  // (identical honesty contract to `allowOwnListener` above), just at a
  // 10.0.0.0/8 address rather than loopback, since safe-fetch's own listener
  // can only ever bind loopback in this test process.
  const asPrivateNetworkHost = {
    classifyAddressOverride: (address: string, policy?: 'public-only' | 'allow-private') =>
      address === '127.0.0.1' ? classifyAddress('10.0.0.1', policy) : classifyAddress(address, policy),
    classifyHostnameOverride: (hostname: string, policy?: 'public-only' | 'allow-private') =>
      hostname === '127.0.0.1' ? classifyHostname('10.0.0.1', policy) : classifyHostname(hostname, policy),
  };

  it('refuses a private-network address under the default public-only tier (Buzz relay shape)', async () => {
    await expect(
      safeFetch(`http://127.0.0.1:${privatePort}/`, {
        allowInsecureHttp: true,
        ...asPrivateNetworkHost,
      }),
    ).rejects.toMatchObject({ reason: 'hostname_refused', addressReason: 'private' });
  });

  it('accepts the SAME private-network address under allow-private (Prometheus/Loki/Grafana shape)', async () => {
    const result = await safeFetch(`http://127.0.0.1:${privatePort}/`, {
      allowInsecureHttp: true,
      addressPolicy: 'allow-private',
      ...asPrivateNetworkHost,
    });
    expect(result.status).toBe(200);
  });

  it('still refuses cloud metadata under allow-private — the tier never widens link-local', async () => {
    await expect(
      safeFetch('https://169.254.169.254/latest/meta-data/', { addressPolicy: 'allow-private' }),
    ).rejects.toMatchObject({ reason: 'hostname_refused', addressReason: 'link-local' });
  });

  it("accepts a self-hosted-naming-convention hostname (http://prometheus:9090 shape) only under allow-private", async () => {
    const bareHostname = {
      classifyAddressOverride: () => ({ allowed: true as const }),
      classifyHostnameOverride: (hostname: string, policy?: 'public-only' | 'allow-private') =>
        hostname === '127.0.0.1' ? classifyHostname('prometheus', policy) : classifyHostname(hostname, policy),
    };
    await expect(
      safeFetch(`http://127.0.0.1:${privatePort}/`, { allowInsecureHttp: true, ...bareHostname }),
    ).rejects.toMatchObject({ reason: 'hostname_refused', addressReason: 'reserved' });

    const result = await safeFetch(`http://127.0.0.1:${privatePort}/`, {
      allowInsecureHttp: true,
      addressPolicy: 'allow-private',
      ...bareHostname,
    });
    expect(result.status).toBe(200);
  });
});

describe('resolveAndValidate — DNS rebinding (FR-034)', () => {
  it('refuses a name resolving to a MIX of permitted and forbidden addresses', async () => {
    const dns = require('node:dns') as typeof import('node:dns');
    const original = dns.promises.lookup;
    // A name whose owner answers with one public and one link-local address.
    // Filtering down to the permitted one would accept a name whose owner has
    // demonstrated intent to reach a forbidden destination.
    (dns.promises as { lookup: unknown }).lookup = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ];
    try {
      await expect(resolveAndValidate('https://rebind.test/x')).rejects.toMatchObject({
        reason: 'address_refused',
        addressReason: 'link-local',
      });
    } finally {
      (dns.promises as { lookup: unknown }).lookup = original;
    }
  });

  it('returns the ONE address it validated, so the connection cannot re-resolve', async () => {
    const dns = require('node:dns') as typeof import('node:dns');
    const original = dns.promises.lookup;
    let lookups = 0;
    (dns.promises as { lookup: unknown }).lookup = async () => {
      lookups += 1;
      // The second answer would be forbidden — but there must not BE a second
      // lookup, because the first result is pinned for the connection.
      return lookups === 1
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '169.254.169.254', family: 4 }];
    };
    try {
      const resolved = await resolveAndValidate('https://pinned.test/x');
      expect(resolved.address).toBe('93.184.216.34');
      expect(lookups).toBe(1);
    } finally {
      (dns.promises as { lookup: unknown }).lookup = original;
    }
  });

  it('refuses a name that does not resolve at all, rather than falling through', async () => {
    await expect(
      resolveAndValidate('https://this-name-does-not-exist.invalid/x'),
    ).rejects.toMatchObject({ reason: 'dns_failure' });
  });
});

describe('resolveAndValidate — allowPlainHttpToPrivate (per-connection private-network http opt-in)', () => {
  const lax = { addressPolicy: 'allow-private' as const };
  // The deployment's named ranges (INTEGRATIONS_PRIVATE_HTTP_CIDRS). Deliberately
  // includes loopback, link-local and CGNAT ranges to prove listing them permits
  // nothing: the address-class rule always applies too.
  const cidrs = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fd00::/8', '127.0.0.0/8', '169.254.0.0/16', '100.64.0.0/10', 'fe80::/10', '0.0.0.0/0'];
  const optIn = { ...lax, allowPlainHttpToPrivate: true, allowedPrivateCidrs: cidrs };

  it('refuses plain http by default, and the refusal names the setting for a self-hosted provider', async () => {
    const err = await resolveAndValidate('http://10.0.1.60:9090/', lax).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SafeFetchError);
    expect(err).toMatchObject({ reason: 'scheme_not_https' });
    expect((err as Error).message).toContain('only https is permitted for provider URLs');
    expect((err as Error).message).toContain('an org admin can allow plain http to a private address on this connection');
  });

  it('does not mention the setting on a strict (public-only) caller, where no such setting exists', async () => {
    const err = await resolveAndValidate('http://example.test/').catch((e: unknown) => e);
    expect(err).toMatchObject({ reason: 'scheme_not_https' });
    expect((err as Error).message).not.toContain('org admin');
  });

  it.each([
    ['http://10.0.1.60:9090/api/v1/query', '10.0.1.60'],
    ['http://172.16.4.2:3000/', '172.16.4.2'],
    ['http://192.168.1.20:3100/', '192.168.1.20'],
    ['http://[fd00::1]:9090/', 'fd00::1'],
    ['http://[::ffff:10.0.0.9]/', '::ffff:a00:9'], // WHATWG URL normalizes the mapped form,
  ])('allows %s with the opt-in', async (url, address) => {
    const resolved = await resolveAndValidate(url, optIn);
    expect(resolved.address).toBe(address);
  });

  it.each([
    ['http://127.0.0.1:9090/'],
    ['http://[::1]:9090/'],
    ['http://169.254.169.254/latest/meta-data/'],
    ['http://[::ffff:169.254.169.254]/'],
    ['http://[fe80::1]/'],
    ['http://100.64.0.1/'],
    ['http://93.184.216.34/'],
    ['http://8.8.8.8/'],
  ])('still refuses %s with the opt-in', async (url) => {
    await expect(
      resolveAndValidate(url, optIn),
    ).rejects.toBeInstanceOf(SafeFetchError);
  });

  it('refuses CGNAT over plain http even though the allow-private tier permits it over https', async () => {
    await expect(resolveAndValidate('https://100.64.0.1/', lax)).resolves.toMatchObject({ address: '100.64.0.1' });
    await expect(
      resolveAndValidate('http://100.64.0.1/', optIn),
    ).rejects.toMatchObject({ reason: 'scheme_not_https' });
  });

  it('refuses a public address over plain http with the opt-in, naming the private-only rule', async () => {
    const err = await resolveAndValidate('http://93.184.216.34/', optIn).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ reason: 'scheme_not_https' });
    expect((err as Error).message).toContain('only to a private address');
  });

  it('never permits a non-http scheme', async () => {
    for (const url of ['file:///etc/passwd', 'gopher://10.0.0.1/', 'ftp://10.0.0.1/']) {
      await expect(
        resolveAndValidate(url, optIn),
      ).rejects.toMatchObject({ reason: 'scheme_not_https' });
    }
  });

  describe('over DNS', () => {
    const dns = require('node:dns') as typeof import('node:dns');
    const original = dns.promises.lookup;
    afterEach(() => {
      (dns.promises as { lookup: unknown }).lookup = original;
    });

    it('allows a self-hosted name (http://prometheus:9090) that resolves only to private addresses', async () => {
      (dns.promises as { lookup: unknown }).lookup = async () => [
        { address: '10.0.1.60', family: 4 },
        { address: 'fd12:3456::60', family: 6 },
      ];
      const resolved = await resolveAndValidate('http://prometheus:9090/', optIn);
      expect(resolved.address).toBe('10.0.1.60');
    });

    it('refuses a name answering with one private and one CGNAT address over plain http', async () => {
      (dns.promises as { lookup: unknown }).lookup = async () => [
        { address: '10.0.1.60', family: 4 },
        { address: '100.64.1.1', family: 4 },
      ];
      await expect(
        resolveAndValidate('http://grafana.internal:3000/', optIn),
      ).rejects.toMatchObject({ reason: 'scheme_not_https' });
    });

    it('refuses a name resolving to a public address over plain http', async () => {
      (dns.promises as { lookup: unknown }).lookup = async () => [{ address: '93.184.216.34', family: 4 }];
      await expect(
        resolveAndValidate('http://loki.example.com:3100/', optIn),
      ).rejects.toMatchObject({ reason: 'scheme_not_https' });
    });
  });
});

describe('safeFetch — allowPlainHttpToPrivate judges with the real classifier', () => {
  let server: Server;
  let port: number;

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
    port = await listen(server);
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  // A test process can only listen on loopback, so a successful end-to-end
  // plain-http fetch to a private address cannot be staged here; the allowed
  // cases are proven through resolveAndValidate above, which is exactly what
  // safeFetch calls afresh on the first request AND on every redirect hop.
  // What CAN be proven end to end is that the private-only rule is never
  // loosened by the classifier test seam: an override that lets the tier pass
  // loopback still does not let plain http connect to it.
  it('refuses loopback over plain http without connecting, even when an override passes the tier', async () => {
    const rec = recorder();
    await expect(
      safeFetch(`http://127.0.0.1:${port}/`, {
        addressPolicy: 'allow-private',
        allowPlainHttpToPrivate: true,
        allowedPrivateCidrs: ['127.0.0.0/8'],
        onConnect: rec.onConnect,
        ...allowOwnListener,
      }),
    ).rejects.toMatchObject({ reason: 'scheme_not_https' });
    expect(rec.connections).toHaveLength(0);
  });
});

describe('resolveAndValidate — allowPlainHttpToPrivate needs the deployment\'s CIDR list', () => {
  const base = { addressPolicy: 'allow-private' as const, allowPlainHttpToPrivate: true };

  it('refuses plain http to a private address when no CIDRs are configured (the default)', async () => {
    await expect(resolveAndValidate('http://10.0.1.60:9090/', base)).rejects.toMatchObject({ reason: 'scheme_not_https' });
    await expect(
      resolveAndValidate('http://10.0.1.60:9090/', { ...base, allowedPrivateCidrs: [] }),
    ).rejects.toMatchObject({ reason: 'scheme_not_https' });
  });

  it('allows a private address inside a listed CIDR', async () => {
    await expect(
      resolveAndValidate('http://10.0.1.60:9090/', { ...base, allowedPrivateCidrs: ['10.0.1.60/32'] }),
    ).resolves.toMatchObject({ address: '10.0.1.60' });
    await expect(
      resolveAndValidate('http://[fd00::60]:9090/', { ...base, allowedPrivateCidrs: ['fd00::/64'] }),
    ).resolves.toMatchObject({ address: 'fd00::60' });
  });

  it('refuses a private address outside every listed CIDR', async () => {
    const err = await resolveAndValidate('http://10.0.2.5:3100/', { ...base, allowedPrivateCidrs: ['10.0.1.0/24'] }).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ reason: 'scheme_not_https' });
    expect((err as Error).message).toContain("inside this deployment's allowed ranges");
  });

  it.each([
    ['http://127.0.0.1:9090/', ['127.0.0.0/8']],
    ['http://169.254.169.254/latest/meta-data/', ['169.254.0.0/16']],
    ['http://100.64.0.1/', ['100.64.0.0/10']],
    ['http://8.8.8.8/', ['0.0.0.0/0']],
    ['http://[fe80::1]/', ['fe80::/10']],
  ])('never allows %s even when a CIDR covering it is listed', async (url, allowedPrivateCidrs) => {
    await expect(resolveAndValidate(url, { ...base, allowedPrivateCidrs })).rejects.toBeInstanceOf(SafeFetchError);
  });

  it('judges every DNS answer against the CIDRs, not just the first', async () => {
    const dns = require('node:dns') as typeof import('node:dns');
    const original = dns.promises.lookup;
    (dns.promises as { lookup: unknown }).lookup = async () => [
      { address: '10.0.1.60', family: 4 },
      { address: '10.0.9.9', family: 4 },
    ];
    try {
      await expect(
        resolveAndValidate('http://prometheus:9090/', { ...base, allowedPrivateCidrs: ['10.0.1.0/24'] }),
      ).rejects.toMatchObject({ reason: 'scheme_not_https' });
    } finally {
      (dns.promises as { lookup: unknown }).lookup = original;
    }
  });
});
