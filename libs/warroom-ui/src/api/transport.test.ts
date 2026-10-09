// transport.test.ts — the host transport seam
// (specs/20260914-090029-edge-desktop-parity, T025; transport-seam §1).
//
// With a transport, every request goes through it and global `fetch` is never
// touched; without one, behaviour is byte-identical to before the seam
// existed. Both directions matter: the first is what makes the Edge renderer
// work behind `connect-src 'none'`, the second is what keeps `apps/web`
// unchanged.
import { __resetWarRoomHostForTests, configureWarRoomUi, type RealtimeConnection, type WarRoomTransport } from '../host';
import { fetchJson, fetchVoid } from './client';
import { fetchArtifactBlob } from './warroom';
import { wireRoom } from '../warroom/hooks/useLiveRoom';
import { QueryClient } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eventsKey } from '../warroom/hooks/useIncidentEvents';
import { voicePartialKey } from '../warroom/hooks/useVoice';

const ROUTES = {
  org: (s: string) => `/o/${s}`,
  warroom: (s: string, i: string) => `/o/${s}/incidents/${i}`,
  postmortem: (s: string, i: string) => `/o/${s}/incidents/${i}/postmortem`,
  comms: (s: string, i: string) => `/o/${s}/incidents/${i}/comms`,
  status: (s: string, i: string) => `/o/${s}/incidents/${i}/status`,
  context: (s: string, i: string) => `/o/${s}/incidents/${i}/context`,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('WarRoomHost.transport — requests', () => {
  const realFetch = globalThis.fetch;
  let fetchSpy: jest.Mock;

  beforeEach(() => {
    fetchSpy = jest.fn(async () => jsonResponse({ via: 'fetch' }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    __resetWarRoomHostForTests();
  });

  it('uses the transport and never calls global fetch', async () => {
    const calls: Array<{ url: string; init: { method: string; headers: Record<string, string>; body?: string } }> = [];
    const transport: WarRoomTransport = {
      request: async (url, init) => {
        calls.push({ url, init });
        return jsonResponse({ via: 'transport' });
      },
      realtime: () => {
        throw new Error('not used here');
      },
    };
    configureWarRoomUi({
      apiBase: 'https://landfall-edge.invalid',
      getAccessToken: () => null,
      href: ROUTES,
      transport,
    });

    await expect(fetchJson<{ via: string }>('https://landfall-edge.invalid/me', { method: 'POST', body: { a: 1 } })).resolves.toEqual({
      via: 'transport',
    });
    await fetchVoid('https://landfall-edge.invalid/x');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({
      url: 'https://landfall-edge.invalid/me',
      init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"a":1}' },
    });
    expect(calls[1]!.init).toEqual({ method: 'GET', headers: { 'Content-Type': 'application/json' } });
    // No token was configured, so no Authorization header crossed the seam.
    expect(calls.some((c) => 'Authorization' in c.init.headers)).toBe(false);
  });

  it('fetchArtifactBlob goes through the same transport and returns its bytes', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const transport: WarRoomTransport = {
      request: async () => new Response(bytes, { status: 200, headers: { 'content-type': 'application/octet-stream' } }),
      realtime: () => {
        throw new Error('not used here');
      },
    };
    configureWarRoomUi({ apiBase: 'https://landfall-edge.invalid', getAccessToken: () => null, href: ROUTES, transport });
    const blob = await fetchArtifactBlob('/o/acme/incidents/i1/artifacts/a1/open');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a non-2xx from the transport is reported exactly like a network one', async () => {
    const transport: WarRoomTransport = {
      request: async () => jsonResponse({ message: 'sign in to use this' }, 401),
      realtime: () => {
        throw new Error('not used here');
      },
    };
    configureWarRoomUi({ apiBase: 'https://landfall-edge.invalid', getAccessToken: () => null, href: ROUTES, transport });
    await expect(fetchJson('https://landfall-edge.invalid/me')).rejects.toThrow('sign in to use this');
  });

  it('without a transport, global fetch is used with the same init (apps/web unchanged)', async () => {
    configureWarRoomUi({ apiBase: 'https://api.example', getAccessToken: () => 'tok', href: ROUTES });
    await expect(fetchJson<{ via: string }>('https://api.example/me', { method: 'POST', body: { a: 1 } })).resolves.toEqual({
      via: 'fetch',
    });
    expect(fetchSpy).toHaveBeenCalledWith('https://api.example/me', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
      body: '{"a":1}',
    });
  });
});

describe('wireRoom — the live feed over a RealtimeConnection', () => {
  function fakeConnection(): RealtimeConnection & {
    fire(event: string, payload?: unknown): void;
    emitted: Array<{ event: string; payload: unknown }>;
    closed: boolean;
  } {
    const handlers = new Map<string, Array<(p: unknown) => void>>();
    return {
      emitted: [],
      closed: false,
      on(event, handler) {
        handlers.set(event, [...(handlers.get(event) ?? []), handler]);
      },
      emit(event, payload) {
        this.emitted.push({ event, payload });
      },
      close() {
        this.closed = true;
      },
      fire(event, payload) {
        for (const h of handlers.get(event) ?? []) h(payload);
      },
    };
  }

  afterEach(() => __resetWarRoomHostForTests());

  it('subscribes on connect, resyncs from the last seq on reconnect, and patches the timeline cache', () => {
    const queryClient = new QueryClient();
    const conn = fakeConnection();
    const connected: boolean[] = [];
    wireRoom(conn, { slug: 'acme', incident: 'i1', queryClient, setRealtimeConnected: (c) => connected.push(c) });

    conn.fire('connect');
    expect(connected).toEqual([true]);
    expect(conn.emitted).toEqual([{ event: 'incident.subscribe', payload: { incidentId: 'i1' } }]);

    conn.fire('incident.event', { seq: 3, type: 'chat.message', incidentId: 'i1' });
    conn.fire('incident.event', { seq: 5, type: 'chat.message' });
    conn.fire('incident.event', { seq: 3, type: 'chat.message' }); // duplicate, deduped by seq
    conn.fire('incident.event', { seq: 9, type: 'chat.message', incidentId: 'other' }); // another room, ignored
    expect((queryClient.getQueryData(eventsKey('acme', 'i1')) as Array<{ seq: number }>).map((e) => e.seq)).toEqual([3, 5]);

    conn.fire('disconnect');
    expect(connected).toEqual([true, false]);
    conn.fire('connect');
    expect(conn.emitted.at(-1)).toEqual({ event: 'resync', payload: { incidentId: 'i1', sinceSeq: 5 } });
  });

  it('holds voice.partial in its cache and clears it on the finalized segment', () => {
    const queryClient = new QueryClient();
    const conn = fakeConnection();
    wireRoom(conn, { slug: 'acme', incident: 'i1', queryClient, setRealtimeConnected: () => undefined });
    conn.fire('voice.partial', { text: 'we think the', incidentId: 'i1' });
    expect(queryClient.getQueryData(voicePartialKey('acme', 'i1'))).toEqual({ text: 'we think the', incidentId: 'i1' });
    conn.fire('incident.event', { seq: 1, type: 'voice.segment' });
    expect(queryClient.getQueryData(voicePartialKey('acme', 'i1'))).toBeNull();
  });

  it('the hook names socket.io-client only through the lazily-imported adapter', () => {
    // `useLiveRoom.ts` must not import `socket.io-client` statically: with a
    // transport supplied the adapter module is never evaluated, which is what
    // keeps the socket client out of the Edge renderer bundle. Asserted on
    // the source here and on the built bundle in apps/edge.
    const hook = readFileSync(join(__dirname, '..', 'warroom', 'hooks', 'useLiveRoom.ts'), 'utf8');
    expect(hook).not.toMatch(/from 'socket\.io-client'/);
    const adapter = readFileSync(join(__dirname, '..', 'warroom', 'hooks', 'socketIoRealtime.ts'), 'utf8');
    expect(adapter).toMatch(/await import\('socket\.io-client'\)/);
  });
});
