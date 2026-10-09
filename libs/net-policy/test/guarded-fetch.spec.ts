// guarded-fetch.spec.ts — specs/107-url-read-time-revalidation. Proves
// guardedFetch is a real, drop-in `typeof fetch` replacement for a telemetry
// plugin's `r.ok`/`r.status`/`r.json()`/`r.headers.get(...)` usage, not just
// that the guard itself doesn't crash.
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { classifyAddress, classifyHostname } from '../src/ip-policy';
import { guardedFetch } from '../src/guarded-fetch';
import { SafeFetchError } from '../src/safe-fetch';

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

// Identical honesty contract to safe-fetch.spec.ts's own test seam: permit
// exactly this suite's own loopback listener, delegate every other address to
// the real production classifier.
const allowOwnListener = {
  classifyAddressOverride: (address: string) => (address === '127.0.0.1' ? ({ allowed: true } as const) : classifyAddress(address)),
  classifyHostnameOverride: (hostname: string) => (hostname === '127.0.0.1' ? ({ allowed: true } as const) : classifyHostname(hostname)),
};

describe('guardedFetch', () => {
  let server: Server;
  let port: number;
  let lastRequest: { method?: string; url?: string; headers: Record<string, string | string[] | undefined>; body: string } | undefined;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        lastRequest = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
        if (req.url === '/unauthorized') {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'nope' }));
          return;
        }
        if (req.url === '/huge') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end('x'.repeat(2 * 1024 * 1024));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, method: req.method, path: req.url }));
      });
    });
    port = await listen(server);
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const base = () => `http://127.0.0.1:${port}`;
  const fetchImpl = () => guardedFetch({ allowInsecureHttp: true, timeoutMs: 5_000, ...allowOwnListener });

  it('performs a real GET and returns a genuine Response — .ok/.status/.json() all work', async () => {
    const f = fetchImpl();
    const r = await f(`${base()}/metrics`, { headers: { accept: 'application/json' } });
    expect(r.ok).toBe(true);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, method: 'GET', path: '/metrics' });
  });

  it('performs a real POST with a body, and the server receives it', async () => {
    const f = fetchImpl();
    const r = await f(`${base()}/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer secret' },
      body: JSON.stringify({ query: 'up' }),
    });
    expect(r.status).toBe(200);
    expect(lastRequest?.method).toBe('POST');
    expect(lastRequest?.headers.authorization).toBe('Bearer secret');
    expect(lastRequest?.body).toBe(JSON.stringify({ query: 'up' }));
  });

  it('passes a non-2xx status straight through as a Response, not a thrown error (matches real fetch)', async () => {
    const f = fetchImpl();
    const r = await f(`${base()}/unauthorized`);
    expect(r.ok).toBe(false);
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ error: 'nope' });
  });

  it('rejects an unsupported method rather than silently mishandling it', async () => {
    const f = fetchImpl();
    await expect(f(`${base()}/x`, { method: 'DELETE' })).rejects.toBeInstanceOf(SafeFetchError);
  });

  it('THROWS (never returns a Response) for a forbidden destination', async () => {
    const f = guardedFetch({ allowInsecureHttp: true, timeoutMs: 5_000 }); // no allowOwnListener override
    await expect(f(`${base()}/x`)).rejects.toBeInstanceOf(SafeFetchError);
  });

  it('enforces a per-call maxBytes override', async () => {
    const f = guardedFetch({ allowInsecureHttp: true, timeoutMs: 5_000, maxBytes: 1024, ...allowOwnListener });
    await expect(f(`${base()}/huge`)).rejects.toMatchObject({ reason: 'response_too_large' });
  });

  it('a generous override (the telemetry-read shape) succeeds where the IdP-tuned default would not', async () => {
    const f = guardedFetch({ allowInsecureHttp: true, timeoutMs: 30_000, maxBytes: 8 * 1024 * 1024, ...allowOwnListener });
    const r = await f(`${base()}/huge`);
    expect(r.status).toBe(200);
    expect((await r.text()).length).toBe(2 * 1024 * 1024);
  });
});
