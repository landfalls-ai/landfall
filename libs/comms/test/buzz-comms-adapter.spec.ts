// buzz-comms-adapter.spec.ts — the Buzz CommsAdapter through a fake relay:
// target parsing, thread tags on the signed event, the canvas replace path, and
// the three refusals (unconfigured tenant, foreign channel, relay rejection).
// Nothing here touches a network; the key is a throwaway.
import { CANVAS_END, CANVAS_START, generateIdentity, threadRootOf, type RelayClient } from '@landfall/buzz-bridge';
import { BuzzCommsAdapter, type BuzzResolvedConfig } from '../src';

type Event = Parameters<RelayClient['publish']>[0];

const CHANNEL = '11111111-2222-4333-8444-555555555555';
const ROOT = 'a'.repeat(64);
const REPLY = 'b'.repeat(64);
const ctx = { tenantId: '00000000-0000-4000-8000-000000000001', incidentId: 'inc-1', sentBy: 'admin' };

function harness(opts: { config?: BuzzResolvedConfig | undefined; reject?: boolean; canvas?: string } = {}) {
  const published: Event[] = [];
  const identity = generateIdentity();
  const config: BuzzResolvedConfig | undefined =
    'config' in opts ? opts.config : { relayUrl: 'https://relay', channelId: CHANNEL, secretKey: identity.secretKey };
  const relay: RelayClient = {
    publish: async (event) => {
      published.push(event);
      return opts.reject ? { ok: false, message: 'nope' } : { ok: true, id: event.id };
    },
    query: async () => (opts.canvas === undefined ? [] : [{ content: opts.canvas } as Event]),
    count: async () => 0,
  };
  const adapter = new BuzzCommsAdapter(() => relay, async () => config);
  return { adapter, published, identity };
}

describe('BuzzCommsAdapter', () => {
  it('supports only buzz: targets', () => {
    const { adapter } = harness();
    expect(adapter.supports(`buzz:${CHANNEL}`)).toBe(true);
    expect(adapter.supports('#incidents')).toBe(false);
    expect(adapter.supports('C0123ABC')).toBe(false);
  });

  it('publishes a signed top-level message for a bare channel target', async () => {
    const { adapter, published, identity } = harness();
    const r = await adapter.send({ channel: `buzz:${CHANNEL}`, body: 'hello' }, ctx);
    expect(r).toMatchObject({ ok: true, simulated: false });
    expect(published).toHaveLength(1);
    const ev = published[0];
    expect(ev.pubkey).toBe(identity.pubkey);
    expect(ev.content).toBe('hello');
    expect(ev.tags).toEqual([['h', CHANNEL]]);
    expect(r.output).toBe(ev.id);
  });

  it('carries NIP-10 root and reply tags from the target', async () => {
    const { adapter, published } = harness();
    await adapter.send({ channel: `buzz:${CHANNEL}!root=${ROOT}!reply=${REPLY}`, body: 'in thread' }, ctx);
    expect(threadRootOf(published[0])).toBe(ROOT);
    expect(published[0].tags).toEqual(expect.arrayContaining([['e', ROOT, '', 'root'], ['e', REPLY, '', 'reply']]));
  });

  it('replaces only the Landfall section of the current canvas document', async () => {
    const before = `# Team notes\nkeep me\n\n${CANVAS_START}\nold\n${CANVAS_END}\n\ntrailing`;
    const { adapter, published } = harness({ canvas: before });
    const block = `${CANVAS_START}\nnew block\n${CANVAS_END}`;
    const r = await adapter.send({ channel: `buzz:${CHANNEL}!canvas`, body: block }, ctx);
    expect(r.ok).toBe(true);
    expect(published[0].kind).toBe(40100);
    expect(published[0].content).toBe(`# Team notes\nkeep me\n\n${block}\n\ntrailing`);
  });

  it('records a failure for an unconfigured tenant and never publishes', async () => {
    const { adapter, published } = harness({ config: undefined });
    const r = await adapter.send({ channel: `buzz:${CHANNEL}`, body: 'x' }, ctx);
    expect(r).toMatchObject({ ok: false, simulated: false, error: 'buzz not configured for tenant' });
    expect(published).toHaveLength(0);
  });

  it('refuses a target addressed to a channel other than the connected one', async () => {
    const { adapter, published } = harness();
    const other = '99999999-2222-4333-8444-555555555555';
    const r = await adapter.send({ channel: `buzz:${other}`, body: 'x' }, ctx);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/not the connected channel/);
    expect(published).toHaveLength(0);
  });

  it('reports a relay rejection as a failure, not an exception', async () => {
    const { adapter } = harness({ reject: true });
    const r = await adapter.send({ channel: `buzz:${CHANNEL}`, body: 'x' }, ctx);
    expect(r).toMatchObject({ ok: false, error: 'nope' });
  });
});
