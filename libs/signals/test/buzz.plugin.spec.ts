// buzz.plugin.spec.ts — the Buzz source plugin through a fake relay: the two
// read operations, their filters, the id check, and that the plugin exposes no
// write path (its only collaborator is a `query`-only reader).
import { BuzzPlugin } from '../src/plugins/buzz/buzz.plugin';

const CHANNEL = '11111111-2222-4333-8444-555555555555';
const ctx = { tenantId: 't1', actorId: 'agent' };

function harness() {
  const calls: Array<Array<Record<string, unknown>>> = [];
  const relay = {
    query: async (filters: Array<Record<string, unknown>>) => {
      calls.push(filters);
      return filters[0].ids ? [{ id: (filters[0].ids as string[])[0], content: 'root' }] : [{ content: 'a' }, { content: 'b' }];
    },
  };
  return { plugin: new BuzzPlugin({ channelId: CHANNEL, relay }), calls };
}

describe('BuzzPlugin', () => {
  it('advertises two read operations under source buzz', () => {
    const { plugin } = harness();
    expect(plugin.source).toBe('buzz');
    expect(plugin.operations().map((o) => o.operation)).toEqual(['channel.messages', 'thread']);
  });

  it('reads channel messages scoped to the connected channel with bounded limits', async () => {
    const { plugin, calls } = harness();
    const r = await plugin.invoke('channel.messages', { since: '1700000000', limit: '999' }, ctx);
    expect(r.source).toBe('buzz');
    expect(calls[0][0]).toEqual({ kinds: [9, 40002], '#h': [CHANNEL], limit: 200, since: 1700000000 });
    expect(r.raw).toHaveLength(2);
  });

  it('reads a thread as root + replies by message id', async () => {
    const { plugin, calls } = harness();
    const id = 'c'.repeat(64);
    const r = (await plugin.invoke('thread', { messageId: id.toUpperCase() }, ctx)).raw as { root: unknown; replies: unknown[] };
    expect(r.root).toMatchObject({ id });
    expect(r.replies).toHaveLength(2);
    expect(calls.some((f) => f[0]['#e'] && (f[0]['#e'] as string[])[0] === id)).toBe(true);
  });

  it('refuses a malformed message id and an unknown operation', async () => {
    const { plugin } = harness();
    await expect(plugin.invoke('thread', { messageId: 'nope' }, ctx)).rejects.toThrow(/64-hex/);
    await expect(plugin.invoke('post', {}, ctx)).rejects.toThrow(/Unknown buzz operation/);
  });
});
