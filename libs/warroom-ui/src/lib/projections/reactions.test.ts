import type { IncidentEvent } from '../../api/incidents';
import { projectReactions } from './reactions';

const react = (
  seq: number,
  actorId: string,
  targetSeq: number,
  kind: string,
  remove?: boolean,
): IncidentEvent => ({
  seq,
  type: 'chat.reaction',
  actorType: 'human',
  actorId,
  payload: remove ? { targetSeq, kind, remove } : { targetSeq, kind },
});

describe('projectReactions', () => {
  it('is empty with no reactions', () => {
    expect(projectReactions([{ seq: 1, type: 'chat.message', payload: { text: 'x' } }]).size).toBe(0);
  });

  it('collects actors per target and kind', () => {
    const m = projectReactions([
      react(10, 'alice', 3, 'on_it'),
      react(11, 'bob', 3, 'on_it'),
      react(12, 'alice', 3, 'pin'),
      react(13, 'carol', 5, 'confirmed'),
    ]);
    expect([...m.keys()]).toEqual([3, 5]);
    expect([...(m.get(3)!.on_it ?? [])]).toEqual(['alice', 'bob']);
    expect([...(m.get(3)!.pin ?? [])]).toEqual(['alice']);
    expect([...(m.get(5)!.confirmed ?? [])]).toEqual(['carol']);
  });

  it('remove clears only that actor and that kind, and prunes empties', () => {
    const m = projectReactions([
      react(10, 'alice', 3, 'on_it'),
      react(11, 'bob', 3, 'on_it'),
      react(12, 'alice', 3, 'pin'),
      react(13, 'alice', 3, 'on_it', true),
      react(14, 'alice', 3, 'pin', true),
      react(15, 'carol', 7, 'ruled_out'),
      react(16, 'carol', 7, 'ruled_out', true),
    ]);
    expect([...(m.get(3)!.on_it ?? [])]).toEqual(['bob']);
    expect(m.get(3)!.pin).toBeUndefined();
    expect(m.has(7)).toBe(false);
  });

  it('is idempotent for a repeated reaction by the same actor', () => {
    const m = projectReactions([react(1, 'alice', 3, 'pin'), react(2, 'alice', 3, 'pin')]);
    expect(m.get(3)!.pin!.size).toBe(1);
  });

  it('applies rows in seq order regardless of input order', () => {
    const m = projectReactions([react(2, 'alice', 3, 'on_it', true), react(1, 'alice', 3, 'on_it')]);
    expect(m.size).toBe(0);
  });

  it('ignores unknown kinds, missing targets, missing actors and a remove for nothing', () => {
    const noActor: IncidentEvent = { seq: 1, type: 'chat.reaction', payload: { targetSeq: 3, kind: 'pin' } };
    const m = projectReactions([
      react(2, 'alice', 3, 'thumbs_up'),
      { seq: 3, type: 'chat.reaction', actorId: 'alice', payload: { kind: 'pin' } },
      noActor,
      react(4, 'bob', 9, 'pin', true),
    ]);
    expect(m.size).toBe(0);
  });

  it('falls back to payload.humanActorId when actorId is absent', () => {
    const m = projectReactions([
      { seq: 1, type: 'chat.reaction', payload: { targetSeq: 2, kind: 'confirmed', humanActorId: 'h-x' } },
    ]);
    expect([...(m.get(2)!.confirmed ?? [])]).toEqual(['h-x']);
  });
});
