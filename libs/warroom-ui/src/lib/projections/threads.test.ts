import type { IncidentEvent } from '../../api/incidents';
import { projectThreads, rootOf } from './threads';

const msg = (seq: number, inReplyToSeq?: number): IncidentEvent => ({
  seq,
  type: 'chat.message',
  payload: inReplyToSeq === undefined ? { text: `m${seq}` } : { text: `m${seq}`, inReplyToSeq },
});

describe('projectThreads', () => {
  it('is empty when nothing is a reply', () => {
    expect(projectThreads([msg(1), msg(2), msg(3)]).size).toBe(0);
    expect(projectThreads([]).size).toBe(0);
  });

  it('groups direct replies under their root in seq order', () => {
    const t = projectThreads([msg(1), msg(2), msg(3, 1), msg(4), msg(5, 1), msg(6, 4)]);
    expect([...t.entries()]).toEqual([
      [1, [3, 5]],
      [4, [6]],
    ]);
  });

  it('follows a reply-to-a-reply chain to the root', () => {
    const t = projectThreads([msg(1), msg(2, 1), msg(3, 2), msg(4, 3)]);
    expect([...t.entries()]).toEqual([[1, [2, 3, 4]]]);
  });

  it('treats a reply whose parent is not on the timeline as its own root', () => {
    const t = projectThreads([msg(5, 2), msg(6, 5)]);
    expect([...t.entries()]).toEqual([[2, [5, 6]]]);
  });

  it('does not loop on a self-reply or a cycle', () => {
    const t = projectThreads([msg(1, 1), msg(2, 3), msg(3, 2)]);
    expect(t.size).toBeGreaterThan(0);
    expect(rootOf([msg(2, 3), msg(3, 2)], 2)).toBe(3);
  });

  it('ignores a malformed inReplyToSeq', () => {
    const bad: IncidentEvent = { seq: 2, type: 'chat.message', payload: { inReplyToSeq: '1' } };
    expect(projectThreads([msg(1), bad]).size).toBe(0);
  });
});

describe('rootOf', () => {
  const events = [msg(1), msg(2, 1), msg(3, 2), msg(4)];
  it('returns the chain root for a reply and the seq itself for a root', () => {
    expect(rootOf(events, 3)).toBe(1);
    expect(rootOf(events, 2)).toBe(1);
    expect(rootOf(events, 1)).toBe(1);
    expect(rootOf(events, 4)).toBe(4);
    expect(rootOf(events, 99)).toBe(99);
  });
});
