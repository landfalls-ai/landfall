import { authorKey, continuationFlags } from './authorKey';

describe('authorKey', () => {
  it('keys a human message by its actorId, an agent row by "agent", a companion row by its human', () => {
    expect(authorKey({ type: 'chat.message', actorId: 'u1' })).toBe('human:u1');
    expect(authorKey({ type: 'agent.finding' })).toBe('agent');
    expect(authorKey({ type: 'claim.staged' })).toBe('agent');
    expect(authorKey({ type: 'edge.finding', payload: { humanActorId: 'h1' } })).toBe('edge:h1');
    expect(authorKey({ type: 'edge.query', payload: { humanActorId: 'h1' } })).toBe('edge:h1');
    expect(authorKey({ type: 'voice.segment', payload: { speaker: 'bob' } })).toBe('voice:bob');
  });
  it("an admitted claim is its author's voice: the central agent's are Beacon's, a human's are that companion's", () => {
    expect(authorKey({ type: 'claim.staged', payload: { displayName: 'Diagnosis Agent' } })).toBe(
      'agent',
    );
    expect(
      authorKey({
        type: 'claim.staged',
        payload: { humanActorId: 'h-carol', displayName: 'collab-carol' },
      }),
    ).toBe('edge:h-carol');
  });
  it('20260921-101054 (T020): run progress has no voice; it is folded into one row elsewhere', () => {
    expect(authorKey({ type: 'agent.step', payload: { step: 'querying' } })).toBeNull();
    expect(authorKey({ type: 'agent.run.started' })).toBeNull();
  });
  it('system lines have no voice', () => {
    expect(authorKey({ type: 'status.changed' })).toBeNull();
    expect(
      authorKey({ type: 'edge.participant.joined', payload: { humanActorId: 'h1' } }),
    ).toBeNull();
  });
});

describe('continuationFlags', () => {
  it('marks consecutive rows of one voice as continuations; a system line or activity group breaks the turn', () => {
    const rows = [
      { type: 'agent.finding' },
      { type: 'agent.finding' },
      { type: 'agent.hypothesis.raised' },
      { kind: 'query-group' as const },
      { type: 'agent.finding' },
      { type: 'chat.message', actorId: 'u1' },
      { type: 'chat.message', actorId: 'u1' },
      { type: 'chat.message', actorId: 'u2' },
    ];
    expect(continuationFlags(rows)).toEqual([false, true, true, false, false, false, true, false]);
  });
});
