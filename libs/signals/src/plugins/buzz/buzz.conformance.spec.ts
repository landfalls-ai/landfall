// buzz.conformance.spec.ts, 20260906-204144-data-source-sdk (T069): the kind contract on
// the Buzz plugin through a fake relay. Buzz is the catalog's `chat` source: two read
// operations, no canonical capability object, so the suite's metrics/logs blocks are
// no-ops; the invoke fixtures go through the plugin's own channel-scoped relay reads and
// the `thread` fixture uses a well-formed 64-hex message id so the id check passes. The
// relay reader is `query`-only, which is also the whole write surface (none). No network.
import { BuzzPlugin } from './buzz.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };
const CHANNEL = '11111111-2222-4333-8444-555555555555';
const ROOT_ID = 'c'.repeat(64);

/** A relay that answers a root-by-id query with the root and every other query with two channel messages. */
function relay() {
  return {
    query: async (filters: Array<Record<string, unknown>>) =>
      filters[0]?.ids
        ? [{ id: (filters[0].ids as string[])[0], content: 'root', tags: [['h', CHANNEL]] }]
        : [
            { content: 'a', tags: [['h', CHANNEL]] },
            { content: 'b', tags: [['h', CHANNEL]] },
          ],
  };
}

sourceConformance('buzz', () => new BuzzPlugin({ channelId: CHANNEL, relay: relay() }), {
  invoke: {
    'channel.messages': { params: { limit: '2' } },
    thread: { params: { messageId: ROOT_ID } },
  },
  ctx: CTX,
});
