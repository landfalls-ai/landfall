// Contract test: what buildChannelMessage()/buildCanvas() produce must have the
// same kind and the same tag names/order as the captured fixture. When T071
// replaces the placeholder fixture with a real capture, this test is what tells
// src/constants.ts whether it is right.
import { verifyEvent } from 'nostr-tools';
import fixture from './fixtures/buzz-messages-sample.json';
import { buildCanvas, buildChannelMessage, isAuthTag, threadRootOf, type AuthTag } from '../src/events';
import { generateIdentity } from '../src/identity';
import { KIND_CANVAS, KIND_CHANNEL_MESSAGE } from '../src/constants';

const tagShape = (tags: string[][]) => tags.map((t) => (t[0] === 'e' ? `${t[0]}:${t[3] ?? ''}` : t[0]));

describe('events contract (T010)', () => {
  const id = generateIdentity();
  const channelId = fixture.channelId;

  it('a top-level message has the fixture kind and tag layout', () => {
    const ev = buildChannelMessage({ channelId, content: 'hi', secretKey: id.secretKey, createdAt: 1757000000 });
    expect(ev.kind).toBe(fixture.topLevel.kind);
    expect(ev.kind).toBe(KIND_CHANNEL_MESSAGE);
    expect(tagShape(ev.tags)).toEqual(tagShape(fixture.topLevel.tags));
    expect(ev.tags[0]).toEqual(['h', channelId]);
    expect(verifyEvent(ev)).toBe(true);
    expect(ev.pubkey).toBe(id.pubkey);
  });

  it('a reply has the fixture kind and tag layout, root before reply', () => {
    const root = fixture.topLevel.id;
    const reply = fixture.reply.tags[2][1];
    const ev = buildChannelMessage({ channelId, content: 'reply', root, reply, secretKey: id.secretKey });
    expect(ev.kind).toBe(fixture.reply.kind);
    expect(tagShape(ev.tags)).toEqual(tagShape(fixture.reply.tags));
    expect(ev.tags).toEqual([
      ['h', channelId],
      ['e', root, '', 'root'],
      ['e', reply, '', 'reply'],
    ]);
    expect(threadRootOf(ev)).toBe(root);
    expect(threadRootOf(fixture.reply)).toBe(root);
  });

  it('a reply without a root is refused', () => {
    expect(() => buildChannelMessage({ channelId, content: 'x', reply: '2'.repeat(64), secretKey: id.secretKey })).toThrow(/thread root/);
  });

  it('appends the owner attestation tag last when present', () => {
    const authTag: AuthTag = ['auth', 'c'.repeat(64), 'kind=40002', 'd'.repeat(128)];
    expect(isAuthTag(authTag)).toBe(true);
    expect(isAuthTag(['auth', 'nope'])).toBe(false);
    const ev = buildChannelMessage({ channelId, content: 'x', root: '1'.repeat(64), authTag, secretKey: id.secretKey });
    expect(ev.tags[ev.tags.length - 1]).toEqual(authTag);
  });

  it('a canvas event has the fixture kind and group tag', () => {
    const ev = buildCanvas({ channelId, content: '# doc', secretKey: id.secretKey });
    expect(ev.kind).toBe(fixture.canvas.kind);
    expect(ev.kind).toBe(KIND_CANVAS);
    expect(tagShape(ev.tags)).toEqual(tagShape(fixture.canvas.tags));
    expect(verifyEvent(ev)).toBe(true);
  });
});
