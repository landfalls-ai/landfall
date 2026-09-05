import { nip98 } from 'nostr-tools';
import { FetchRelayClient, RelayHttpError, type FetchLike } from '../src/relay-client';
import { buildChannelMessage } from '../src/events';
import { generateIdentity } from '../src/identity';

const channelId = '11111111-2222-4333-8444-555555555555';

function fakeFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: Parameters<FetchLike>[1] }> = [];
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return { ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) };
  };
  return { impl, calls };
}

describe('relay client (T011)', () => {
  const id = generateIdentity();

  it('publishes a signed event with a NIP-98 header bound to the body', async () => {
    const { impl, calls } = fakeFetch(200, { ok: true, id: 'abc' });
    const client = new FetchRelayClient('https://relay.example/', id.secretKey, impl);
    const event = buildChannelMessage({ channelId, content: 'hello', secretKey: id.secretKey });

    const result = await client.publish(event);
    expect(result).toEqual({ ok: true, id: 'abc', message: undefined });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://relay.example/events');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.body).toBe(JSON.stringify(event));
    const auth = calls[0].init.headers.authorization;
    const authEvent = await nip98.unpackEventFromToken(auth);
    await expect(nip98.validateEvent(authEvent, 'https://relay.example/events', 'POST', event)).resolves.toBe(true);
  });

  it('queries and counts with filters as the JSON body', async () => {
    const q = fakeFetch(200, [{ id: 'x' }]);
    const client = new FetchRelayClient('https://relay.example', id.secretKey, q.impl);
    const filters = [{ kinds: [40002], '#h': [channelId], limit: 5 }];
    await expect(client.query(filters)).resolves.toEqual([{ id: 'x' }]);
    expect(q.calls[0].url).toBe('https://relay.example/query');
    expect(JSON.parse(q.calls[0].init.body!)).toEqual(filters);

    const c = fakeFetch(200, { count: 3 });
    const client2 = new FetchRelayClient('https://relay.example', id.secretKey, c.impl);
    await expect(client2.count(filters)).resolves.toBe(3);
    expect(c.calls[0].url).toBe('https://relay.example/count');
  });

  it('surfaces a non-2xx as RelayHttpError with status and path', async () => {
    const { impl } = fakeFetch(403, { error: 'not a member' });
    const client = new FetchRelayClient('https://relay.example', id.secretKey, impl);
    await expect(client.count([])).rejects.toBeInstanceOf(RelayHttpError);
    await expect(client.count([])).rejects.toMatchObject({ status: 403, path: '/count' });
  });

  it('aborts a hung relay call after the timeout and refuses an insecure relay (PR #2185 review)', async () => {
    let signal: AbortSignal | undefined;
    const impl: FetchLike = async (_url, init) => {
      signal = init.signal;
      return { ok: true, status: 200, text: async () => '{"count":1}' };
    };
    const client = new FetchRelayClient('https://relay.example', id.secretKey, { fetchImpl: impl, timeoutMs: 50 });
    await client.count([]);
    expect(signal).toBeInstanceOf(AbortSignal);

    const hung: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
    const slow = new FetchRelayClient('https://relay.example', id.secretKey, { fetchImpl: hung, timeoutMs: 20 });
    await expect(slow.count([])).rejects.toMatchObject({ name: 'TimeoutError' });

    expect(() => new FetchRelayClient('http://relay.example', id.secretKey, impl)).toThrow(/https/);
    expect(() => new FetchRelayClient('http://localhost:8084', id.secretKey, impl)).not.toThrow();
    expect(() => new FetchRelayClient('http://localhost:8084', id.secretKey, { fetchImpl: impl, allowInsecureLoopback: false })).toThrow(/https/);
  });
});
