// transport.spec.ts — the renderer's host transport over a fake bridge
// (specs/20260914-090029-edge-desktop-parity, T043; transport-seam §7).
import type { ApiRequestResult, EdgeRpcEnvelope, IpcVerb, RoomEventsResult } from '../src/daemon/ipc/protocol';
import { createEdgeTransport, EDGE_SENTINEL_ORIGIN, type BridgeCall } from '../src/panel/ui/transport';
import { destinationFromRoute, routeFor } from '../src/panel/ui/navigation';

type Call = { verb: IpcVerb; params: Record<string, unknown>; options?: { timeoutMs?: number } };

function fakeBridge(answer: (call: Call) => EdgeRpcEnvelope<unknown> | Promise<EdgeRpcEnvelope<unknown>>): { call: BridgeCall; calls: Call[] } {
  const calls: Call[] = [];
  const call: BridgeCall = async <T,>(verb: IpcVerb, params: Record<string, unknown> = {}, options?: { timeoutMs?: number }) => {
    const c: Call = { verb, params, ...(options ? { options } : {}) };
    calls.push(c);
    return (await answer(c)) as EdgeRpcEnvelope<T>;
  };
  return { call, calls };
}

const answered = (partial: Partial<Extract<ApiRequestResult, { outcome: 'answered' }>>): EdgeRpcEnvelope<ApiRequestResult> => ({
  ok: true,
  result: { outcome: 'answered', status: 200, ok: true, body: {}, servedFrom: 'network', ...partial },
});

describe('request() — strips the sentinel origin and rebuilds a Response', () => {
  it('sends (method, path, body) and never a URL, a header or a token', async () => {
    const bridge = fakeBridge(() => answered({ body: { hello: 'world' } }));
    const t = createEdgeTransport(bridge.call);
    const res = await t.request(`${EDGE_SENTINEL_ORIGIN}/o/acme/incidents/i1/state?x=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer should-not-cross' },
      body: '{"a":1}',
    });
    expect(bridge.calls).toEqual([
      { verb: 'api.request', params: { method: 'POST', path: '/o/acme/incidents/i1/state?x=1', body: { a: 1 }, accept: 'json' } },
    ]);
    expect(JSON.stringify(bridge.calls)).not.toContain('should-not-cross');
    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ hello: 'world' });
  });

  it('a non-2xx answer keeps its status and body (the lib parses the message)', async () => {
    const t = createEdgeTransport(fakeBridge(() => answered({ status: 422, ok: false, body: { message: 'nope' } })).call);
    const res = await t.request(`${EDGE_SENTINEL_ORIGIN}/x`, { method: 'GET', headers: {} });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toEqual({ message: 'nope' });
  });

  it('a local refusal is a Response with the refusal status and reason', async () => {
    const t = createEdgeTransport(
      fakeBridge(() => ({ ok: true, result: { outcome: 'rejected-locally', status: 401, reason: 'sign in to use this' } as ApiRequestResult })).call,
    );
    const res = await t.request(`${EDGE_SENTINEL_ORIGIN}/me/organizations`, { method: 'GET', headers: {} });
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ message: 'sign in to use this', rejectedLocally: true });
  });

  it('a daemon that cannot be reached is a 503 with its message, and freshness says so', async () => {
    const t = createEdgeTransport(fakeBridge(() => ({ ok: false, kind: 'daemon-absent', message: 'The Landfall Edge daemon is not running.' })).call);
    const seen: string[] = [];
    t.subscribeFreshness(() => seen.push(JSON.stringify(t.getFreshness())));
    const res = await t.request(`${EDGE_SENTINEL_ORIGIN}/x`, { method: 'GET', headers: {} });
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ message: 'The Landfall Edge daemon is not running.' });
    expect(t.getFreshness().daemonDown).toBe(true);
    expect(seen).toHaveLength(1);
  });

  it('a blob answer becomes bytes with its content type; the artifact open path asks for a blob', async () => {
    const bridge = fakeBridge(() => answered({ body: { base64: Buffer.from('PDF!').toString('base64'), contentType: 'application/pdf' } }));
    const t = createEdgeTransport(bridge.call);
    const res = await t.request(`${EDGE_SENTINEL_ORIGIN}/o/acme/incidents/i1/artifacts/a1/open`, { method: 'GET', headers: {} });
    expect(bridge.calls[0]!.params.accept).toBe('blob');
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(new TextDecoder().decode(await (await res.blob()).arrayBuffer())).toBe('PDF!');
  });

  it('the second brain archive is asked for as a blob, so the zip arrives as bytes', async () => {
    const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x80]);
    const bridge = fakeBridge(() => answered({ body: { base64: zip.toString('base64'), contentType: 'application/zip' } }));
    const t = createEdgeTransport(bridge.call);
    const res = await t.request(`${EDGE_SENTINEL_ORIGIN}/o/acme/memory/vault/archive`, { method: 'GET', headers: {} });
    expect(bridge.calls[0]!.params).toEqual({ method: 'GET', path: '/o/acme/memory/vault/archive', accept: 'blob' });
    expect(Buffer.from(await (await res.blob()).arrayBuffer())).toEqual(zip);
    // The tree and a page stay JSON.
    await t.request(`${EDGE_SENTINEL_ORIGIN}/o/acme/memory/vault/page?path=archive`, { method: 'GET', headers: {} });
    expect(bridge.calls[1]!.params.accept).toBe('json');
  });

  it('a mirror-served answer sets freshness for the stale badge', async () => {
    const t = createEdgeTransport(fakeBridge(() => answered({ servedFrom: 'mirror', freshnessMs: 4200, body: [] })).call);
    await t.request(`${EDGE_SENTINEL_ORIGIN}/o/acme/incidents/i1/events`, { method: 'GET', headers: {} });
    expect(t.getFreshness()).toEqual({ servedFrom: 'mirror', freshnessMs: 4200, daemonDown: false });
  });
});

describe('realtime() — the room.events loop', () => {
  const page = (partial: Partial<RoomEventsResult>): RoomEventsResult => ({
    events: [],
    asOfSeq: -1,
    generation: 0,
    presenceGeneration: 0,
    deliveries: [],
    voicePartials: [],
    connected: true,
    freshnessMs: 0,
    ...partial,
  });

  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

  it('emits connect, dispatches events, resumes from the last asOfSeq and generation, and close() stops it', async () => {
    let n = 0;
    const bridge = fakeBridge(async () => {
      n += 1;
      if (n === 1) return { ok: true, result: page({ events: [{ seq: 1, type: 'chat.message', payload: {}, occurredAt: 't' }], asOfSeq: 1, generation: 3 }) };
      // Then hold: pretend the daemon is waiting.
      await new Promise((r) => setTimeout(r, 200));
      return { ok: true, result: page({ asOfSeq: 1, generation: 3 }) };
    });
    const t = createEdgeTransport(bridge.call);
    const conn = t.realtime({ slug: 'acme', incidentId: 'i1', sinceSeq: null });
    const got: Array<[string, unknown]> = [];
    for (const ev of ['connect', 'disconnect', 'incident.event', 'presence.updated', 'voice.partial', 'incident.delivery'] as const) {
      conn.on(ev, (p) => got.push([ev, p]));
    }
    await tick();
    await tick();
    expect(got[0]).toEqual(['connect', undefined]);
    expect(got[1]).toEqual(['incident.event', { seq: 1, type: 'chat.message', payload: {}, occurredAt: 't', incidentId: 'i1' }]);
    expect(bridge.calls[0]!.params).toEqual({ incidentId: 'i1', sinceSeq: -1, generation: -1, sinceVoiceSeq: -1, timeoutMs: 20_000 });
    expect(bridge.calls[0]!.options).toEqual({ timeoutMs: 25_000 });
    expect(bridge.calls[1]!.params).toMatchObject({ sinceSeq: 1, generation: 3 });
    const before = bridge.calls.length;
    conn.close();
    expect(got.at(-1)).toEqual(['disconnect', 'closed']);
    await new Promise((r) => setTimeout(r, 300));
    expect(bridge.calls.length).toBe(before);
  });

  it('fires presence.updated on a generation change, voice partials and deliveries, and disconnect when connected drops', async () => {
    let n = 0;
    const bridge = fakeBridge(async () => {
      n += 1;
      if (n === 1) return { ok: true, result: page({ presenceGeneration: 1, voicePartials: [{ voiceSeq: 7, payload: { text: 'hi' } }], deliveries: [{ seq: 2 }] }) };
      if (n === 2) return { ok: true, result: page({ presenceGeneration: 1, connected: false }) };
      await new Promise((r) => setTimeout(r, 200));
      return { ok: true, result: page({ presenceGeneration: 1, connected: false }) };
    });
    const t = createEdgeTransport(bridge.call);
    const conn = t.realtime({ slug: 'acme', incidentId: 'i1', sinceSeq: null });
    const got: string[] = [];
    for (const ev of ['connect', 'disconnect', 'presence.updated', 'voice.partial', 'incident.delivery'] as const) conn.on(ev, () => got.push(ev));
    await tick();
    await tick();
    expect(got).toEqual(['connect', 'voice.partial', 'incident.delivery', 'presence.updated', 'disconnect']);
    expect(bridge.calls[1]!.params.sinceVoiceSeq).toBe(7);
    conn.close();
  });

  it('backs off 1 s → 5 s on a verb failure and reports disconnect once', async () => {
    jest.useFakeTimers();
    try {
      const bridge = fakeBridge(() => ({ ok: false, kind: 'daemon-absent', message: 'down' }));
      const t = createEdgeTransport(bridge.call);
      const conn = t.realtime({ slug: 'acme', incidentId: 'i1', sinceSeq: null });
      const got: string[] = [];
      conn.on('disconnect', () => got.push('disconnect'));
      await jest.advanceTimersByTimeAsync(0);
      expect(bridge.calls).toHaveLength(1);
      await jest.advanceTimersByTimeAsync(999);
      expect(bridge.calls).toHaveLength(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(bridge.calls).toHaveLength(2);
      await jest.advanceTimersByTimeAsync(2000);
      expect(bridge.calls).toHaveLength(3);
      await jest.advanceTimersByTimeAsync(4000);
      expect(bridge.calls).toHaveLength(4);
      await jest.advanceTimersByTimeAsync(5000);
      expect(bridge.calls).toHaveLength(5);
      // Never connected, so nothing to report as lost.
      expect(got).toEqual([]);
      conn.close();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('in-app routes (navigation.ts) — what the lib links become', () => {
  it('round-trips every destination and rejects a real URL', () => {
    const cases = [
      { page: 'home' },
      { page: 'incidents' },
      { page: 'attach' },
      { page: 'settings' },
      { page: 'incident', slug: 'acme', incidentId: 'i 1', tab: 'context' },
      { page: 'incident', slug: 'acme', incidentId: 'i1', tab: 'canvas', sub: 'human-2' },
    ] as const;
    for (const dest of cases) expect(destinationFromRoute(routeFor(dest))).toEqual(dest);
    expect(destinationFromRoute('https://app.landfalls.ai/o/acme')).toBeUndefined();
    expect(destinationFromRoute('landfall-edge://nowhere')).toBeUndefined();
  });
});
