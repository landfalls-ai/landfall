// api-request.spec.ts — `api.request` against a real stub control plane
// (specs/20260914-090029-edge-desktop-parity, T033; transport-seam §2).
//
// A real `node:http` server rather than a mocked fetch, for the reason
// `support/stub-control-plane.ts`'s header gives: the 401/refresh/retry path
// and the "nothing token-shaped crosses the bridge" invariant are about what
// goes over a wire, and a mock proves only that a mock was called.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { InMemoryCredentialStore } from '../src/daemon/mirror/credential-store';
import { IPC_VERBS, PROXY_VERBS, READ_VERBS, WRITE_VERBS, FORBIDDEN_VERBS } from '../src/daemon/ipc/protocol';
import type { ApiRequestResult, StatusResult } from '../src/daemon/ipc/protocol';
import { MAX_REQUEST_BODY_BYTES } from '../src/daemon/ipc/proxy-verbs';
import { DaemonRpcClient } from '../src/panel/rpc-client';
import { fakeSocketFactory, type FakeSocket } from './support/fake-socket';
import { startStubControlPlane, STUB_INCIDENT_ID, STUB_JOIN_CODE, STUB_SLUG, type StubControlPlane } from './support/stub-control-plane';

/** A JWT-shaped org token whose `sub` the daemon reads for `status.viewer`.
 * Unsigned on purpose — the daemon never verifies what core-api minted. */
function fakeJwt(claims: Record<string, unknown>): string {
  const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none' })}.${b64(claims)}.sig`;
}

const I = `/o/${STUB_SLUG}/incidents/${STUB_INCIDENT_ID}`;

describe('api.request (transport-seam §2)', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let client: DaemonRpcClient;
  let logged: string[];
  let sockets: FakeSocket[];
  /** Real time plus a test-controlled offset, so a test can let a room go quiet. */
  let clockOffsetMs: number;

  beforeEach(async () => {
    clockOffsetMs = 0;
    const sockets$ = fakeSocketFactory();
    sockets = sockets$.sockets;
    dir = mkdtempSync(join(tmpdir(), 'edge-api-request-'));
    stub = await startStubControlPlane();
    stub.orgHandoffAccessToken = fakeJwt({ sub: 'human-org-1', email: 'a@example.test' });
    logged = [];
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'v.sock'),
      lockPath: join(dir, 'run', 'v.pid'),
      dbPath: join(dir, 'mirror', 'v.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      webBase: 'https://app.example.test',
      credentialStore: new InMemoryCredentialStore(),
      openBrowser: () => undefined,
      socketFactory: sockets$.factory,
      now: () => new Date(Date.now() + clockOffsetMs),
      log: (m) => logged.push(m),
    });
    await daemon.start();
    client = new DaemonRpcClient({ socketPath: daemon.socketPath });
  });

  afterEach(async () => {
    await daemon.stop();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const request = (params: Record<string, unknown>): Promise<ApiRequestResult> =>
    client.call<ApiRequestResult>('api.request', params);

  it('is declared as its own panel-callable group, neither a read nor a write', () => {
    expect([...PROXY_VERBS]).toEqual(['api.request']);
    expect(IPC_VERBS as readonly string[]).toContain('api.request');
    expect(READ_VERBS as readonly string[]).not.toContain('api.request');
    expect(WRITE_VERBS as readonly string[]).not.toContain('api.request');
    for (const forbidden of FORBIDDEN_VERBS) expect(IPC_VERBS as readonly string[]).not.toContain(forbidden);
  });

  it('refuses locally, with an audit line, when nobody is signed in or joined', async () => {
    const result = await request({ method: 'GET', path: `${I}/vetting` });
    expect(result).toEqual({ outcome: 'rejected-locally', status: 401, reason: 'sign in to use this' });
    expect(stub.requests.some((r) => r.includes('/vetting'))).toBe(false);
    expect(logged.some((l) => l.startsWith('api.request refused'))).toBe(true);
  });

  it('proxies an allowed row with the org token, and the envelope carries no token', async () => {
    await client.call('org.signIn', {});
    stub.routes.push({ method: 'GET', path: `${I}/vetting`, status: 200, body: { items: [1, 2] } });

    const result = await request({ method: 'GET', path: `${I}/vetting` });
    expect(result).toEqual({ outcome: 'answered', status: 200, ok: true, body: { items: [1, 2] }, servedFrom: 'network' });

    const idx = stub.requests.findIndex((r) => r === `GET ${I}/vetting`);
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(stub.requestHeaders[idx]!.authorization).toBe(`Bearer ${stub.orgHandoffAccessToken}`);
    expect(stub.requestHeaders[idx]!['x-landfall-client']).toBe('edge-companion');
    expect(JSON.stringify(result)).not.toContain(stub.orgHandoffAccessToken);
    expect(JSON.stringify(result)).not.toContain(stub.orgHandoffRefreshToken);
  });

  it('forwards a JSON body and the query string, and answers a non-2xx as a status, not an error', async () => {
    await client.call('org.signIn', {});
    stub.routes.push({ method: 'POST', path: `${I}/events`, status: 422, body: { message: 'nope' } });
    const result = await request({ method: 'POST', path: `${I}/events?x=1`, body: { type: 'chat.message' } });
    expect(result).toMatchObject({ outcome: 'answered', status: 422, ok: false, body: { message: 'nope' } });
    expect(stub.requests).toContain(`POST ${I}/events?x=1`);
  });

  it('a path outside the allow-list is refused locally with 403 and never leaves the machine', async () => {
    await client.call('org.signIn', {});
    for (const path of [`${I}/remediation/r1/approve`, '/admin/anything', `http://evil.example${I}/events`, `${I}/../x`]) {
      const result = await request({ method: 'POST', path });
      expect(result).toEqual({ outcome: 'rejected-locally', status: 403, reason: 'not an allowed Landfall call' });
    }
    expect(stub.requests.filter((r) => r.includes('remediation') || r.includes('admin') || r.includes('evil'))).toEqual([]);
  });

  it('a 401 on the org token gets one refresh and one retry', async () => {
    await client.call('org.signIn', {});
    const original = stub.orgHandoffAccessToken;
    // First answer 401 (consumed), then 200.
    stub.routes.push({ method: 'GET', path: `${I}/governance`, status: 401, body: { message: 'expired' }, once: true });
    stub.routes.push({ method: 'GET', path: `${I}/governance`, status: 200, body: { ok: 'after refresh' } });

    const result = await request({ method: 'GET', path: `${I}/governance` });
    expect(result).toMatchObject({ outcome: 'answered', status: 200, body: { ok: 'after refresh' } });
    expect(stub.edgeRefreshCalls).toHaveLength(1);
    const attempts = stub.requests.map((r, i) => [r, i] as const).filter(([r]) => r === `GET ${I}/governance`);
    expect(attempts).toHaveLength(2);
    // The retry carried the ROTATED token, not the expired one.
    expect(stub.requestHeaders[attempts[1]![1]]!.authorization).not.toBe(`Bearer ${original}`);
    expect(stub.requestHeaders[attempts[1]![1]]!.authorization).toMatch(/-refreshed-1$/);
  });

  it('a guest (joined by link, signed out) uses the incident session on guest-ok rows only', async () => {
    await client.call('join', { code: STUB_JOIN_CODE });
    stub.routes.push({ method: 'GET', path: `${I}/vetting`, status: 200, body: { ok: true } });

    const allowed = await request({ method: 'GET', path: `${I}/vetting` });
    expect(allowed).toMatchObject({ outcome: 'answered', status: 200 });
    const idx = stub.requests.findIndex((r) => r === `GET ${I}/vetting`);
    expect(stub.requestHeaders[idx]!.authorization).toMatch(/^Bearer /);
    expect(stub.requestHeaders[idx]!.authorization).not.toContain(stub.orgHandoffAccessToken);

    const orgOnly = await request({ method: 'GET', path: '/me/organizations' });
    expect(orgOnly).toEqual({ outcome: 'rejected-locally', status: 401, reason: 'sign in to use this' });
    const adminOnly = await request({ method: 'POST', path: `${I}/claims/7/admit` });
    expect(adminOnly).toEqual({ outcome: 'rejected-locally', status: 403, reason: 'sign in to use this' });
    expect(stub.requests.filter((r) => r.includes('/me/organizations') || r.includes('/admit'))).toEqual([]);
  });

  it('a 401 on the incident session is answered with reason: rejoin (no refresh exists)', async () => {
    await client.call('join', { code: STUB_JOIN_CODE });
    stub.routes.push({ method: 'GET', path: `${I}/state`, status: 401, body: { message: 'expired' } });
    const result = await request({ method: 'GET', path: `${I}/state` });
    expect(result).toMatchObject({ outcome: 'answered', status: 401, ok: false, reason: 'rejoin' });
    expect(stub.edgeRefreshCalls).toEqual([]);
  });

  it('serves GET …/events from the mirror while following the room, without touching the network', async () => {
    stub.events.push({ seq: 1, type: 'chat.message', payload: { text: 'hello' } });
    await client.call('join', { code: STUB_JOIN_CODE });
    const before = stub.requests.length;

    const result = await request({ method: 'GET', path: `${I}/events?sinceSeq=-1` });
    expect(result).toMatchObject({ outcome: 'answered', status: 200, ok: true, servedFrom: 'mirror' });
    const body = (result as Extract<ApiRequestResult, { outcome: 'answered' }>).body as Array<{ seq: number; type: string }>;
    expect(body.map((e) => [e.seq, e.type])).toEqual([[1, 'chat.message']]);
    expect(typeof (result as { freshnessMs?: number }).freshnessMs).toBe('number');
    expect(stub.requests.slice(before).filter((r) => r.startsWith('GET') && r.includes('/events'))).toEqual([]);
  });

  it('a quiet room with its socket up is current; its age counts only once push drops', async () => {
    await client.call('join', { code: STUB_JOIN_CODE });
    sockets.at(-1)!.connect();
    // Let the connect-time catch-up land before the room goes quiet.
    await new Promise((r) => setTimeout(r, 300));
    clockOffsetMs = 5 * 60_000;
    const live = (await request({ method: 'GET', path: `${I}/events?sinceSeq=-1` })) as { servedFrom?: string; freshnessMs?: number };
    expect(live).toMatchObject({ servedFrom: 'mirror', freshnessMs: 0 });

    sockets.at(-1)!.drop();
    const dropped = (await request({ method: 'GET', path: `${I}/events?sinceSeq=-1` })) as { freshnessMs?: number };
    expect(dropped.freshnessMs).toBeGreaterThanOrEqual(5 * 60_000);
  });

  it('refuses a body over the cap before sending anything', async () => {
    await client.call('org.signIn', {});
    const result = await request({ method: 'POST', path: `${I}/events`, body: { blob: 'x'.repeat(MAX_REQUEST_BODY_BYTES + 1) } });
    expect(result).toEqual({ outcome: 'rejected-locally', status: 413, reason: 'body too large' });
    expect(stub.requests.some((r) => r === `POST ${I}/events`)).toBe(false);
  });

  it('answers a blob as base64 and refuses one over ~700 KB with open externally', async () => {
    await client.call('org.signIn', {});
    stub.routes.push({ method: 'GET', path: `${I}/artifacts/a1/open`, status: 200, body: { small: true } });
    const small = await request({ method: 'GET', path: `${I}/artifacts/a1/open`, accept: 'blob' });
    expect(small).toMatchObject({ outcome: 'answered', status: 200, ok: true });
    const blob = (small as Extract<ApiRequestResult, { outcome: 'answered' }>).body as { base64: string; contentType: string };
    expect(Buffer.from(blob.base64, 'base64').toString('utf8')).toBe(JSON.stringify({ small: true }));
    expect(blob.contentType).toContain('application/json');

    stub.routes.push({ method: 'GET', path: `${I}/artifacts/a2/open`, status: 200, body: { big: 'y'.repeat(720 * 1024) } });
    const big = await request({ method: 'GET', path: `${I}/artifacts/a2/open`, accept: 'blob' });
    expect(big).toEqual({ outcome: 'rejected-locally', status: 413, reason: 'open externally' });
  });

  it('status.viewer names the session subject and never anything token-shaped (transport-seam §5)', async () => {
    const before = await client.call<StatusResult>('status');
    expect(before.viewer).toEqual({ humanActorId: null, source: null });

    await client.call('join', { code: STUB_JOIN_CODE });
    const guest = await client.call<StatusResult>('status');
    expect(guest.viewer?.source).toBe('incident');
    expect(typeof guest.viewer?.humanActorId).toBe('string');

    await client.call('org.signIn', {});
    const signedIn = await client.call<StatusResult>('status');
    expect(signedIn.viewer).toEqual({ humanActorId: 'human-org-1', source: 'org' });
    const text = JSON.stringify(signedIn);
    expect(text).not.toContain(stub.orgHandoffAccessToken);
    expect(text).not.toContain(stub.orgHandoffRefreshToken);
    expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./);
  });
});
