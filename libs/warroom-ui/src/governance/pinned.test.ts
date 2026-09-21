// pinned.test.ts — feature 20260921-101054 (FR-016, T031): the pin fold.
import { pinnedEntries, pinnedText, projectPinned } from './pinned';
import type { IncidentEvent } from '../api/incidents';

const chat = (seq: number, text: string, name = 'Dana'): IncidentEvent => ({
  seq,
  type: 'chat.message',
  actorId: 'u-dana',
  occurredAt: `2026-09-21T10:0${seq}:00.000Z`,
  payload: { text, displayName: name },
});
const pin = (seq: number, targetSeq: number, actorId: string, name: string, remove = false): IncidentEvent => ({
  seq,
  type: 'chat.reaction',
  actorId,
  occurredAt: `2026-09-21T10:${10 + seq}:00.000Z`,
  payload: { targetSeq, kind: 'pin', displayName: name, ...(remove ? { remove: true } : {}) },
});

describe('projectPinned / pinnedEntries', () => {
  it('turns a live pin into one entry naming the pinner and quoting the row', () => {
    const events = [chat(0, 'Origin rollback at 10:02 fixed it'), pin(1, 0, 'u-maya', 'Maya')];
    const pinned = projectPinned(events);
    expect(pinned).toHaveLength(1);
    expect(pinned[0]).toMatchObject({ targetSeq: 0, pinSeq: 1, pinnedBy: 'Maya', at: '2026-09-21T10:11:00.000Z' });
    const [entry] = pinnedEntries(events, '2026-09-21T11:00:00.000Z');
    expect(entry.kind).toBe('pinned');
    expect(entry.key).toBe('pinned:0');
    expect(entry.seq).toBe(1);
    expect(entry.label).toBe('Pinned by Maya: Dana — “Origin rollback at 10:02 fixed it”');
  });

  it('an un-pin removes the entry; a second pinner keeps it', () => {
    const base = [chat(0, 'keep me'), pin(1, 0, 'u-maya', 'Maya')];
    expect(projectPinned([...base, pin(2, 0, 'u-maya', 'Maya', true)])).toHaveLength(0);
    const two = [...base, pin(2, 0, 'u-dana', 'Dana'), pin(3, 0, 'u-maya', 'Maya', true)];
    const pinned = projectPinned(two);
    expect(pinned).toHaveLength(1);
    expect(pinned[0].pinnedBy).toBe('Dana');
    expect(pinned[0].pinSeq).toBe(2);
  });

  it('ignores a pin whose target is not on the timeline, and other reaction kinds', () => {
    expect(projectPinned([pin(1, 99, 'u-maya', 'Maya')])).toHaveLength(0);
    const onIt: IncidentEvent = { seq: 1, type: 'chat.reaction', actorId: 'u-maya', payload: { targetSeq: 0, kind: 'on_it' } };
    expect(projectPinned([chat(0, 'x'), onIt])).toHaveLength(0);
  });

  it('names Beacon for an agent row and shortens long text', () => {
    const finding: IncidentEvent = { seq: 0, type: 'agent.finding', payload: { text: 'a'.repeat(200) } };
    const [entry] = pinnedEntries([finding, pin(1, 0, 'u-maya', 'Maya')], '2026-09-21T11:00:00.000Z');
    expect(entry.label).toContain('Beacon — ');
    expect(pinnedText(finding).length).toBe(120);
    expect(pinnedText(finding).endsWith('…')).toBe(true);
  });
});
